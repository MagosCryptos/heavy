// Submitting contract writes: simulate first, then hand to the wallet

import { CHAIN_CONFIG } from '#lib/internals/web3/env.js';
import {
	estimateGas,
	getBlockNumber,
	simulateContract,
	writeContract,
	type WriteContractParameters,
	type WriteContractReturnType
} from '@wagmi/core';
import {
	BaseError,
	ContractFunctionRevertedError,
	encodeFunctionData,
	type Abi,
	type Address,
	type ContractFunctionArgs,
	type ContractFunctionName
} from 'viem';
import { isPlainAccount, wagmiConfig } from '#lib/internals/web3/index.js';
// By module path: tests that mock the web3 barrel whole still get the real,
// unloaded stack here, and writes then go to their mocked wagmiConfig
import { loadedWalletConfig } from '#lib/internals/web3/wallet/walletStack.js';
import { BLOCK_TIME_MS } from '#lib/utils/timing.js';
import { withProtocolErrors } from './errors.js';

type AppConfig = typeof wagmiConfig;

// Highest block a flow step has been seen mined in. A step that follows an
// approval must be simulated against state that includes it.
let minimumBlock = 0n;

// A read RPC behind that block is waited on for up to a block's time, asked
// once a second, and the step fails after that, for Retry to wait again
const BLOCK_POLL_INTERVAL_MS = 1_000;

// Simulated on a node still behind, the step would miss what the last one did
// (an approval, typically) and revert for a reason the chain doesn't have,
// which a quote-bound step reads as its quote gone stale. This is not a
// revert, so the modal offers Retry. Behind a load balancer the head check
// and the simulation can still reach different nodes
const READS_BEHIND_MESSAGE =
	"Your connection to the chain hasn't caught up with the block your last step was mined in. Retry in a moment.";

// Errors from a simulation that reverted. A failed simulation is not always a
// revert (the RPC can be down), and only a revert says the call as built won't
// succeed.
const simulationReverts = new WeakSet<object>();

/** Whether `error` is the revert of a `sendChecked` simulation, so before the wallet was asked */
export function isSimulationRevert(error: unknown): boolean {
	return typeof error === 'object' && error !== null && simulationReverts.has(error);
}

/**
 * Record the block a step's transaction was mined in, so the next simulation
 * waits until the read RPC has caught up to it.
 */
export function noteMinedBlock(blockNumber: bigint): void {
	if (blockNumber > minimumBlock) minimumBlock = blockNumber;
}

/** For tests: forget recorded blocks. */
export function resetMinedBlock(): void {
	minimumBlock = 0n;
}

async function waitForReadsToReach(target: bigint): Promise<void> {
	if (target === 0n) return;
	const deadline = Date.now() + BLOCK_TIME_MS;
	for (;;) {
		const head = await getBlockNumber(wagmiConfig, { cacheTime: 0 });
		if (head >= target) return;
		if (Date.now() >= deadline) throw new Error(READS_BEHIND_MESSAGE);
		await new Promise((resolve) => setTimeout(resolve, BLOCK_POLL_INTERVAL_MS));
	}
}

// What a write gets over its gas estimate: the larger of these two. Its gas
// can grow between the wallet's estimate and the block it lands in: on
// mainnet (2026-11-28, wstETH branch) a rate change cost 267k with exact
// hints, 29k more for each trove inserted next to its place meanwhile, and
// 381k more once both neighbours had moved. Wallets add little or nothing to
// a request without gas: MetaMask none on a custom RPC (half on its own), the
// Rainbow extension none. The reference frontend's figures.
const GAS_MIN_HEADROOM = 100_000n;
const GAS_RELATIVE_HEADROOM_DIVISOR = 4n;

/**
 * The gas to send a simulated write with: its estimate plus headroom, or
 * undefined to leave it to the wallet. A Safe or another contract account
 * has its gas worked out by its own service, and a failed estimate (the
 * simulation passed) leaves the wallet's.
 */
async function gasWithHeadroom(
	parameters: Parameters<typeof encodeFunctionData>[0] & {
		account?: Address | { address: Address } | null;
		address: Address;
		value?: bigint;
	},
	minimum: bigint
): Promise<bigint | undefined> {
	const { account } = parameters;
	const sender = typeof account === 'string' ? account : account?.address;
	if (!sender) return undefined;
	try {
		if (!(await isPlainAccount(sender))) return undefined;
		const estimate = await estimateGas(wagmiConfig, {
			account: sender,
			to: parameters.address,
			data: encodeFunctionData(parameters),
			value: parameters.value,
			chainId: CHAIN_CONFIG.id
		});
		const relative = estimate / GAS_RELATIVE_HEADROOM_DIVISOR;
		return estimate + (relative > minimum ? relative : minimum);
	} catch {
		return undefined;
	}
}

/**
 * Simulate a contract write from the sending account, then submit it.
 *
 * Neither wagmi's writeContract nor viem's wallet path simulates or estimates
 * gas before handing the request to the wallet, so without this a write that
 * will revert reaches the user as a wallet prompt (at best with a "may fail"
 * warning) and the app never learns why. Simulating first turns the revert
 * into a decoded error before any prompt: a TroveExists can be retried at the
 * next owner index, and every other revert can be explained.
 *
 * The write is pinned to the configured chain, whatever the caller named:
 * wagmi passes viem `chain: null` when `chainId` is omitted, which disables
 * viem's check that the wallet is on that chain, so a call built from this
 * deployment's addresses would otherwise submit on another network.
 * Simulation and submission get the same parameters, so the wallet signs
 * exactly what was simulated, with gas for headroom over its estimate
 * (`gasWithHeadroom`) unless the caller set it. A call whose gas can grow by
 * more than the usual headroom passes a larger `minGasHeadroom`.
 */
export async function sendChecked<
	const abi extends Abi | readonly unknown[],
	functionName extends ContractFunctionName<abi, 'nonpayable' | 'payable'>,
	args extends ContractFunctionArgs<abi, 'nonpayable' | 'payable', functionName>,
	chainId extends AppConfig['chains'][number]['id']
>(
	named: WriteContractParameters<abi, functionName, args, AppConfig, chainId>,
	{ minGasHeadroom = GAS_MIN_HEADROOM }: { minGasHeadroom?: bigint } = {}
): Promise<WriteContractReturnType> {
	const parameters = { ...named, chainId: CHAIN_CONFIG.id } as typeof named;
	await waitForReadsToReach(minimumBlock);

	// The simulation decodes with the protocol's errors added, since reverts
	// from BorrowerOperations bubble up through the zappers unchanged.
	try {
		await simulateContract(wagmiConfig, {
			...parameters,
			abi: withProtocolErrors(parameters.abi)
		} as Parameters<typeof simulateContract>[1]);
	} catch (error) {
		if (
			error instanceof BaseError &&
			error.walk((e) => e instanceof ContractFunctionRevertedError)
		) {
			simulationReverts.add(error);
		}
		throw error;
	}

	// Signed through the wallet's own config, which holds the connection. It
	// has loaded by now, since the account came from it; without it the read
	// config answers, and it has no connector to sign with. The signature
	// above is writeContract's own, so this hands over the very parameters the
	// caller's types were checked against.
	const gas = parameters.gas ?? (await gasWithHeadroom(parameters as never, minGasHeadroom));
	return writeContract(
		loadedWalletConfig() ?? wagmiConfig,
		(gas === undefined ? parameters : { ...parameters, gas }) as never
	);
}

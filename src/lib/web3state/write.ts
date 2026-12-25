// Sending a contract call: simulated first, then handed to the wallet. The
// one way a transaction of the app's is sent (`WalletAnswer`), and one a
// transaction alone hands out (`WriteContract`): nothing outside the layer has
// one that is no transaction's

import { clientEstimateGas, clientSimulateContract } from './clientActions.js';
import {
	ConnectorNotConnectedError,
	encodeFunctionData,
	wagmiWriteContract,
	type Abi,
	type Address,
	type Config,
	type ContractFunctionArgs,
	type ContractFunctionName,
	type Hash,
	type WriteContractParameters
} from './sharedPackages.js';
import { clientOf, config, signerSettings, wagmiConfig } from './config.js';
import { isPlainAccount } from './plainAccount.js';
import { revertOf } from './revert.js';

declare const answered: unique symbol;

/**
 * What the wallet handed back for a call sent through a `WriteContract`: the
 * transaction's hash, or the id of a request it will carry out later
 * (`Deferral`). Nothing else makes one, so a transaction sent past the
 * simulation, the pinned chain and the gas below is no step's: it fails the
 * type check
 */
export type WalletAnswer = Hash & { readonly [answered]: true };

/**
 * The function a transaction hands its `send` to ask the wallet with, in the
 * shape of wagmi's `writeContract` without its config and by its name:
 * `send: (writeContract) => writeContract(call)`, with
 * `{ minGasHeadroom }` for a call whose gas can grow by more than the usual
 * headroom. It is the transaction's own: bound to the chain the transaction
 * is of, which its receipt is asked of too, so a `send` that waits for
 * something first writes on that chain whatever the app has turned to
 * meanwhile. The layer exports no other write. Until 2026-12-24 a step
 * imported one that went by the chain the app read as it was called, so such
 * a step, with the app and the wallet turned in its wait, was sent on a
 * network its call was not built for, and its receipt asked of the other.
 */
export type WriteContract = <
	const abi extends Abi | readonly unknown[],
	functionName extends ContractFunctionName<abi, 'nonpayable' | 'payable'>,
	args extends ContractFunctionArgs<abi, 'nonpayable' | 'payable', functionName>,
	chainId extends Config['chains'][number]['id']
>(
	named: WriteContractParameters<abi, functionName, args, Config, chainId>,
	options?: { minGasHeadroom?: bigint }
) => Promise<WalletAnswer>;

// Errors from a simulation that reverted. A failed simulation is not always a
// revert (the RPC can be down), and only a revert says the call as built won't
// succeed.
const simulationReverts = new WeakSet<object>();

/** Whether `error` is the revert of a write's simulation, so before the wallet was asked */
export function isSimulationRevert(error: unknown): boolean {
	return typeof error === 'object' && error !== null && simulationReverts.has(error);
}

/**
 * The gas to send a simulated write with: its estimate plus headroom, or
 * undefined to leave it to the wallet. A multisig or another contract account
 * has its gas worked out by its own service, and a failed estimate (the
 * simulation passed) leaves the wallet's.
 */
async function gasWithHeadroom(
	parameters: Parameters<typeof encodeFunctionData>[0] & {
		account?: Address | { address: Address } | null;
		address: Address;
		// The chain the write is pinned to, which the estimate is of
		chainId: number;
		value?: bigint;
	},
	minimum: bigint
): Promise<bigint | undefined> {
	const { account, chainId: chain } = parameters;
	const sender = typeof account === 'string' ? account : account?.address;
	if (!sender) return undefined;
	try {
		if (!(await isPlainAccount({ address: sender, chainId: chain }))) return undefined;
		const estimate = await clientEstimateGas(clientOf(chain), {
			account: sender,
			to: parameters.address,
			data: encodeFunctionData(parameters),
			value: parameters.value
		});
		// What the app said every write gets (`configure({ gasHeadroom })`; a
		// quarter or 100k unless it did), or what this call asked for at least
		const usual = config.gasHeadroom(estimate);
		return estimate + (usual > minimum ? usual : minimum);
	} catch {
		return undefined;
	}
}

type AbiError = Extract<Abi[number], { type: 'error' }>;

const isError = (item: Abi[number]): item is AbiError => item.type === 'error';

const errorKey = (error: AbiError) =>
	`${error.name}(${error.inputs.map((input) => input.type).join(',')})`;

/** `abi` with each of `errors` it doesn't declare, once */
function withErrors(abi: Abi, errors: Abi): Abi {
	const declared = new Set(abi.filter(isError).map(errorKey));
	const missing = errors.filter((item) => {
		if (!isError(item) || declared.has(errorKey(item))) return false;
		declared.add(errorKey(item));
		return true;
	});
	return [...abi, ...missing];
}

/**
 * Simulate a contract write from the sending account, then have the wallet
 * sign and send it.
 *
 * Neither wagmi's writeContract nor viem's wallet path simulates or estimates
 * gas before handing the request to the wallet, so without this a write that
 * will revert reaches the user as a wallet prompt (at best with a "may fail"
 * warning) and the app never learns why. Simulating first turns the revert
 * into a decoded error before any prompt: one can be answered (another index
 * tried), and every other explained. It is decoded with the app's `errors`
 * added to the call's own ABI, since a revert bubbles up through a contract
 * that doesn't declare it.
 *
 * The write is pinned to `chain`, the one its transaction is of, whatever
 * the call names: wagmi has viem check that the wallet is on the write's
 * chain only for a write that names one (`assertChainId: !!chainId`), so a
 * call built from one deployment's addresses would otherwise be sent on
 * another network.
 * Simulation and write get the same parameters, so the wallet signs exactly
 * what was simulated, with gas for headroom over its estimate
 * (`gasWithHeadroom`) unless the caller set it. A call whose gas can grow by
 * more than the usual headroom passes a larger `minGasHeadroom`.
 */
export function writeContractOn(chain: number): WriteContract {
	return (async (
		named: WriteContractParameters,
		{ minGasHeadroom = 0n }: { minGasHeadroom?: bigint } = {}
	): Promise<WalletAnswer> => {
		const signer = signerSettings();
		const { errors } = config;
		const wagmi = wagmiConfig();
		// A call that names no account is made as whoever signs, which the
		// layer was told: wagmi's simulation would ask the config it is handed
		// for the connected account, and the reads' holds no connection where
		// the wallet's is another. With nobody connected it is wagmi's own
		// refusal, before anything is simulated
		const account = named.account ?? signer.account();
		if (!account) throw new ConnectorNotConnectedError();
		const parameters = { ...named, account, chainId: chain } as typeof named;

		try {
			// On the chain's client, as every read is: the chain said which,
			// and is no parameter of viem's
			const { chainId: _chain, ...call } = parameters;
			await clientSimulateContract(clientOf(chain), {
				...call,
				abi: withErrors(parameters.abi as Abi, errors)
			} as unknown as Parameters<typeof clientSimulateContract>[1]);
		} catch (error) {
			if (revertOf(error)) simulationReverts.add(error as Error);
			throw error;
		}

		// Signed through the config that holds the wallet's connection, which may
		// be another than the reads'. The signature above is wagmi's own, so this
		// hands over the very parameters the caller's types were checked against.
		const gas = parameters.gas ?? (await gasWithHeadroom(parameters as never, minGasHeadroom));
		return (await wagmiWriteContract(
			signer.wagmi?.() ?? wagmi,
			(gas === undefined ? parameters : { ...parameters, gas }) as never
		)) as WalletAnswer;
	}) as WriteContract;
}

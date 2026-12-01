// Reads of the chain, in wagmi's own shapes, answered by the call: the same
// call made again before the chain has moved (calls.ts: a block, a
// transaction, the start of a flow) is answered by what the first one read,
// or joins its request. This is the layer's function interface: a reader
// calls these where it would call wagmi's, so the value a page shows
// (`Web3Value`) and a flow that calls the reader itself hold the same answer.
//
// A call is its contract's address, its function and its arguments, the
// chain, the block and the sender it names if any. The ABI is not part of
// it: one address answers one function of a name and arguments one way.
//
// A call that names no block is made at the pin (position.ts): the chain's
// head as the layer last learnt it, which every call made since names, so a
// reader's calls, and every reader's of the beat, are read of one state of
// the chain. A node that does not hold that block yet (a head pushed a
// moment ago, a node that lags behind the one that reported the head) says
// so, and is asked again a few times before the call has failed.

import {
	getBalance as sendGetBalance,
	getBlockNumber as sendGetBlockNumber,
	readContract as sendReadContract,
	readContracts as sendReadContracts,
	simulateContract as sendSimulateContract,
	type Config,
	type GetBalanceParameters,
	type GetBalanceReturnType,
	type ReadContractParameters,
	type ReadContractReturnType,
	type ReadContractsParameters,
	type ReadContractsReturnType
} from '@wagmi/core';
import type {
	Abi,
	ContractFunctionArgs,
	ContractFunctionName,
	ContractFunctionParameters
} from 'viem';
import { shareCalls, type CallOutcome } from './calls.js';
import { chainId as chainNow, pinFor, type Pin } from './position.js';

// A batch that failed as a whole (the RPC down), which is thrown to whoever
// asked for any of its calls, as wagmi throws it: not one call's failure,
// which `allowFailure` hands back
const failedBatches = new WeakSet<object>();

function failedAsBatch(thrown: unknown): boolean {
	// One call's failure is an Error of viem's; anything else was thrown
	return typeof thrown !== 'object' || thrown === null || failedBatches.has(thrown);
}

// What a call may name beside the contract's own: the chain and the block it
// is read at, and who it is read as
interface CallScope {
	account?: unknown;
	blockNumber?: bigint;
	blockTag?: string;
	chainId?: number;
	value?: bigint;
}

// The chain a call is made on: the one it names, or the one the app reads
// now. Named in what is sent as it is in the key, so the answer kept for a
// chain is that chain's, whichever one wagmi's config is turned to
function onChain<Scope extends { chainId?: number }>(scope: Scope): Scope & { chainId: number } {
	return { ...scope, chainId: scope.chainId ?? chainNow() };
}

// The pin a call is made at; none for one that names its own block
function pinOf(config: Config, scope: CallScope & { chainId: number }): Pin | null {
	if (scope.blockNumber !== undefined || scope.blockTag !== undefined) return null;
	const { chainId } = scope;
	return pinFor(chainId, () =>
		sendGetBlockNumber(config, { chainId, cacheTime: 0 } as Parameters<
			typeof sendGetBlockNumber
		>[1])
	);
}

// A node asked for a block it does not hold yet answers with one of these
// (geth and nethermind, erigon and reth, besu), under viem's own error
const BLOCK_NOT_HELD = /header not found|block not found|unknown block/i;
// It is asked again this often, this many times: a head pushed over a
// socket reached the HTTP endpoint 0.4 to 0.6 s later, where it was late
const BLOCK_WAIT_MS = 250;
const BLOCK_WAITS = 6;

function lacksBlock(thrown: unknown): boolean {
	for (let error = thrown; error instanceof Error; error = error.cause) {
		if (BLOCK_NOT_HELD.test(error.message)) return true;
	}
	return false;
}

/**
 * Sends a call at `pin`'s block (as it names its own, with none), and again
 * while the node that answers does not hold that block yet. `lacks` says so
 * of what a batch came back with, whose calls fail one by one.
 */
async function sendAt<T>(
	pin: Pin | null,
	send: (at: { blockNumber?: bigint }) => Promise<T>,
	lacks: (ended: T) => boolean = () => false
): Promise<T> {
	if (!pin) return send({});
	const blockNumber = await pin.block;
	for (let waits = 0; ; waits++) {
		try {
			const ended = await send({ blockNumber });
			if (waits === BLOCK_WAITS || !lacks(ended)) return ended;
		} catch (thrown) {
			if (waits === BLOCK_WAITS || !lacksBlock(thrown)) throw thrown;
		}
		await new Promise((resolve) => setTimeout(resolve, BLOCK_WAIT_MS));
	}
}

function callKey(
	call: { address: string; functionName: string; args?: unknown },
	scope: CallScope,
	pin: Pin | null
) {
	const { account, blockNumber, blockTag, chainId, value } = scope;
	const sender =
		typeof account === 'object' && account !== null && 'address' in account
			? account.address
			: account;
	return [
		'call',
		call.address,
		call.functionName,
		call.args ?? [],
		{ sender, blockNumber, blockTag, chainId, value, pin: pin?.serial }
	];
}

/** wagmi's `readContract`, answered by the call */
export function readContract<
	config extends Config,
	const abi extends Abi | readonly unknown[],
	functionName extends ContractFunctionName<abi, 'pure' | 'view'>,
	const args extends ContractFunctionArgs<abi, 'pure' | 'view', functionName>
>(
	config: config,
	parameters: ReadContractParameters<abi, functionName, args, config>
): Promise<ReadContractReturnType<abi, functionName, args>> {
	const call = onChain(parameters as unknown as ContractFunctionParameters & CallScope);
	const pin = pinOf(config, call);
	const [answer] = shareCalls<ReadContractReturnType<abi, functionName, args>>(
		[callKey(call, call, pin)],
		async () => [
			{
				status: 'success',
				result: await sendAt(pin, (at) =>
					sendReadContract(config, { ...call, ...at } as unknown as typeof parameters)
				)
			}
		]
	);
	return answer!;
}

/**
 * wagmi's `readContracts`, each call answered on its own: the calls nothing
 * has answered go out in one batch, and the rest are answered by what is
 * held. A reader that allows no failure is thrown that of its first call
 * that failed.
 */
export async function readContracts<
	config extends Config,
	const contracts extends readonly ContractFunctionParameters[],
	allowFailure extends boolean = true
>(
	config: config,
	parameters: ReadContractsParameters<contracts, allowFailure, config>
): Promise<ReadContractsReturnType<contracts, allowFailure>> {
	const batch = onChain(
		parameters as unknown as {
			contracts: readonly ContractFunctionParameters[];
			allowFailure?: boolean;
		} & CallScope
	);
	const allowFailure = batch.allowFailure ?? true;
	// With no call to make, no head is asked for
	const pin = batch.contracts.length > 0 ? pinOf(config, batch) : null;
	const answers = shareCalls<unknown>(
		batch.contracts.map((call) => callKey(call, batch, pin)),
		async (unanswered) => {
			// Each call's own outcome is asked for, whatever the batch allows:
			// sent as one that allows none, a single revert would be the answer
			// to every call of it, for whoever else joined one as well
			const ended = await sendAt(
				pin,
				(at) =>
					sendReadContracts(config, {
						...batch,
						...at,
						allowFailure: true,
						contracts: unanswered.map((index) => batch.contracts[index]!)
					} as ReadContractsParameters<
						readonly ContractFunctionParameters[],
						boolean,
						config
					>) as Promise<CallOutcome<unknown>[]>,
				(outcomes) => outcomes.some((each) => each.status === 'failure' && lacksBlock(each.error))
			).catch((thrown: unknown) => {
				if (typeof thrown === 'object' && thrown !== null) failedBatches.add(thrown);
				throw thrown;
			});
			return ended;
		}
	);
	const results = allowFailure
		? await Promise.all(
				answers.map((answer) =>
					answer.then(
						(result) => ({ status: 'success' as const, result }),
						(error: Error) => {
							if (failedAsBatch(error)) throw error;
							return { status: 'failure' as const, error };
						}
					)
				)
			)
		: await Promise.all(answers);
	return results as ReadContractsReturnType<contracts, allowFailure>;
}

/** wagmi's `getBalance`, answered by the address */
export function getBalance<config extends Config>(
	config: config,
	parameters: GetBalanceParameters<config>
): Promise<GetBalanceReturnType> {
	const asked = onChain(parameters as GetBalanceParameters & CallScope);
	const pin = pinOf(config, asked);
	const { address, blockNumber, blockTag, chainId } = asked;
	const [answer] = shareCalls<GetBalanceReturnType>(
		[['balance', address, { blockNumber, blockTag, chainId, pin: pin?.serial }]],
		async () => [
			{
				status: 'success',
				result: await sendAt(pin, (at) =>
					sendGetBalance(config, { ...asked, ...at } as typeof parameters)
				)
			}
		]
	);
	return answer!;
}

/**
 * A read that has to be made as a simulation, since the function it calls is
 * not a view (one that writes as it answers, and is never sent):
 * wagmi's `simulateContract`, answered by the call and whoever it is made as.
 * Never the simulation before a send, which must see the chain as it is:
 * that one is wagmi's own.
 */
export const simulateRead = ((
	config: Config,
	parameters: ContractFunctionParameters & CallScope
) => {
	const call = onChain(parameters);
	const pin = pinOf(config, call);
	const [answer] = shareCalls<unknown>([['simulate', ...callKey(call, call, pin)]], async () => [
		{
			status: 'success',
			result: await sendAt(pin, (at) =>
				sendSimulateContract(config, { ...call, ...at } as Parameters<
					typeof sendSimulateContract
				>[1])
			)
		}
	]);
	return answer!;
}) as typeof sendSimulateContract;

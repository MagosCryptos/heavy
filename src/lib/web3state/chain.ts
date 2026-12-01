// Reads of the chain, in wagmi's own shapes, answered by the call: the same
// call made again before the chain has moved (calls.ts: a block, a
// transaction, the start of a flow) is answered by what the first one read,
// or joins its request. This is the layer's function interface: a reader
// calls these where it would call wagmi's, so the value a page shows
// (`Web3Value`) and a flow that calls the reader itself hold the same answer.
//
// A call is its contract's address, its function and its arguments, and the
// block or sender it names if any. The ABI is not part of it: one address
// answers one function of a name and arguments one way.

import {
	getBalance as sendGetBalance,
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
import { chainId as chainNow } from './position.js';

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

function callKey(
	call: { address: string; functionName: string; args?: unknown },
	scope: CallScope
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
		{ sender, blockNumber, blockTag, chainId, value }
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
	const [answer] = shareCalls<ReadContractReturnType<abi, functionName, args>>(
		[callKey(call, call)],
		async () => [
			{ status: 'success', result: await sendReadContract(config, call as typeof parameters) }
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
	const answers = shareCalls<unknown>(
		batch.contracts.map((call) => callKey(call, batch)),
		async (unanswered) => {
			// Each call's own outcome is asked for, whatever the batch allows:
			// sent as one that allows none, a single revert would be the answer
			// to every call of it, for whoever else joined one as well
			const ended: readonly unknown[] = await sendReadContracts(config, {
				...batch,
				allowFailure: true,
				contracts: unanswered.map((index) => batch.contracts[index]!)
			} as ReadContractsParameters<readonly ContractFunctionParameters[], boolean, config>).catch(
				(thrown: unknown) => {
					if (typeof thrown === 'object' && thrown !== null) failedBatches.add(thrown);
					throw thrown;
				}
			);
			return ended as CallOutcome<unknown>[];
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
	const { address, blockNumber, blockTag, chainId } = asked;
	const [answer] = shareCalls<GetBalanceReturnType>(
		[['balance', address, { blockNumber, blockTag, chainId }]],
		async () => [
			{ status: 'success', result: await sendGetBalance(config, asked as typeof parameters) }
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
	const [answer] = shareCalls<unknown>([['simulate', ...callKey(call, call)]], async () => [
		{
			status: 'success',
			result: await sendSimulateContract(config, call as Parameters<typeof sendSimulateContract>[1])
		}
	]);
	return answer!;
}) as typeof sendSimulateContract;

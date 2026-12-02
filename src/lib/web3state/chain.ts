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
// the chain. It names the block's hash, and has the node refuse a block that
// is no longer part of the chain (EIP-1898), so a call is of that block or
// has failed. A node that does not hold the block yet (a head pushed a
// moment ago, a node that lags behind the one that reported the head) says
// so, and is asked again a few times before the call has failed; one that
// says the block left the chain has the head asked for anew.
//
// viem puts a single call that names a hash in no batch of its own making,
// so where the chain's client batches through Multicall3 a single call goes
// out as a batch of one, which viem merges with every other of the tick and
// the block: the calls of a beat stay one request.

import {
	getBalance as sendGetBalance,
	getBlock as sendGetBlock,
	getClient,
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
	Address,
	ContractFunctionArgs,
	ContractFunctionName,
	ContractFunctionParameters,
	Hex
} from 'viem';
import { getBalance as getBalanceOf } from 'viem/actions';
import { shareCalls, type CallOutcome } from './calls.js';
import { blockLeft, chainId as chainNow, pinFor, type Block, type Pin } from './position.js';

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
	blockHash?: string;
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
	if (
		scope.blockNumber !== undefined ||
		scope.blockTag !== undefined ||
		scope.blockHash !== undefined
	)
		return null;
	const { chainId } = scope;
	return pinFor(chainId, async () => {
		const head = await sendGetBlock(config, { chainId, blockTag: 'latest' } as Parameters<
			typeof sendGetBlock
		>[1]);
		// The latest block has both; one still being built has neither
		if (head.number === null || head.hash === null) throw new Error('The head is not a block yet');
		return { number: head.number, hash: head.hash };
	});
}

// A node asked for a block it does not hold yet answers with one of these
// (geth and nethermind, erigon and reth, besu), under viem's own error
const BLOCK_NOT_HELD = /header (for hash )?not found|block not found|unknown block/i;
// One that holds the block and does not count it part of the chain, asked
// with `requireCanonical`: a node that has not made it its head yet (the
// same RPC said so of a head it had just reported once in 70 beats, measured
// 2026-12-02), or, when it goes on saying so, a block reorganised away
const BLOCK_LEFT = /not (currently )?canonical/i;
// It is asked again this often, this many times: a head pushed over a
// socket reached the HTTP endpoint 0.4 to 0.6 s later, where it was late
const BLOCK_WAIT_MS = 250;
const BLOCK_WAITS = 6;

function says(thrown: unknown, what: RegExp): boolean {
	for (let error = thrown; error instanceof Error; error = error.cause) {
		if (what.test(error.message)) return true;
	}
	return false;
}

// How a call names the pin's block
interface AtBlock {
	blockHash?: Hex;
	requireCanonical?: true;
}

/**
 * Sends a call at `pin`'s block (as it names its own, with none), and again
 * while the node that answers does not hold that block yet, or does not
 * count it part of the chain yet. `failures` are what the calls of a batch
 * failed with, which fail one by one. A node that still says the block is
 * not part of the chain when the waits are over is believed: the block left
 * the chain, the head is asked for anew, and the call has failed with what
 * the node said.
 */
async function sendAt<T>(
	chainId: number,
	pin: Pin | null,
	send: (at: AtBlock, block: Block | null) => Promise<T>,
	failures: (ended: T) => unknown[] = () => []
): Promise<T> {
	if (!pin) return send({}, null);
	const block = await pin.block;
	const at = { blockHash: block.hash, requireCanonical: true } as const;
	for (let waits = 0; ; waits++) {
		let failed: unknown[];
		let ended: { value: T } | { thrown: unknown };
		try {
			const value = await send(at, block);
			ended = { value };
			failed = failures(value);
		} catch (thrown) {
			ended = { thrown };
			failed = [thrown];
		}
		const left = failed.some((each) => says(each, BLOCK_LEFT));
		const again = left || failed.some((each) => says(each, BLOCK_NOT_HELD));
		if (!again || waits === BLOCK_WAITS) {
			if (left) blockLeft(chainId, block);
			if ('thrown' in ended) throw ended.thrown;
			return ended.value;
		}
		await new Promise((resolve) => setTimeout(resolve, BLOCK_WAIT_MS));
	}
}

// The Multicall3 the chain's client batches calls through, where it does:
// `aggregates` says a call sent as a batch is merged with the others of its
// tick, `none` that the chain has no Multicall3 to send a batch through.
// With no client to ask (a chain wagmi was not given) neither is said
function multicallOf(config: Config, chainId: number) {
	const client = getClient(config, { chainId } as Parameters<typeof getClient>[1]);
	const address: Address | undefined = client?.chain?.contracts?.multicall3?.address;
	return {
		client,
		address,
		aggregates: address !== undefined && Boolean(client?.batch?.multicall),
		none: client !== undefined && address === undefined
	};
}

// What a call may name and still be sent as a batch of one
const BATCHABLE = new Set(['abi', 'address', 'functionName', 'args', 'chainId']);

const outcomeOf = <T>(sent: Promise<T>): Promise<CallOutcome<T>> =>
	sent.then(
		(result) => ({ status: 'success' as const, result }),
		(error: Error) => ({ status: 'failure' as const, error })
	);

// One call at the pin's block: as a batch of one where that is merged with
// the tick's other calls, and as itself otherwise
async function sendOne(
	config: Config,
	call: ContractFunctionParameters & { chainId: number },
	at: AtBlock
): Promise<unknown> {
	if (
		at.blockHash !== undefined &&
		multicallOf(config, call.chainId).aggregates &&
		Object.keys(call).every((key) => BATCHABLE.has(key))
	) {
		const { chainId, ...contract } = call;
		const [outcome] = (await sendReadContracts(config, {
			...at,
			chainId,
			allowFailure: true,
			contracts: [contract]
		} as ReadContractsParameters<
			readonly ContractFunctionParameters[],
			boolean,
			Config
		>)) as CallOutcome<unknown>[];
		if (!outcome || outcome.status === 'failure') {
			throw outcome?.error ?? new Error('The batch brought no answer for its call');
		}
		return outcome.result;
	}
	return sendReadContract(config, { ...call, ...at } as unknown as ReadContractParameters);
}

function callKey(
	call: { address: string; functionName: string; args?: unknown },
	scope: CallScope,
	pin: Pin | null
) {
	const { account, blockHash, blockNumber, blockTag, chainId, value } = scope;
	const sender =
		typeof account === 'object' && account !== null && 'address' in account
			? account.address
			: account;
	return [
		'call',
		call.address,
		call.functionName,
		call.args ?? [],
		{ sender, blockHash, blockNumber, blockTag, chainId, value, pin: pin?.serial }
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
				result: (await sendAt(call.chainId, pin, (at) =>
					sendOne(config, call, at)
				)) as ReadContractReturnType<abi, functionName, args>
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
			const contracts = unanswered.map((index) => batch.contracts[index]!);
			const ended = await sendAt(
				batch.chainId,
				pin,
				(at) => {
					// wagmi sends a batch one call at a time on a chain with no
					// Multicall3, and drops the hash as it does: sent here, each
					// call names it
					if (at.blockHash !== undefined && multicallOf(config, batch.chainId).none) {
						const { contracts: _, allowFailure: __, ...scope } = batch;
						return Promise.all(
							contracts.map((contract) =>
								outcomeOf(
									sendReadContract(config, {
										...scope,
										...contract,
										...at
									} as unknown as ReadContractParameters)
								)
							)
						);
					}
					return sendReadContracts(config, {
						...batch,
						...at,
						allowFailure: true,
						contracts
					} as ReadContractsParameters<
						readonly ContractFunctionParameters[],
						boolean,
						config
					>) as Promise<CallOutcome<unknown>[]>;
				},
				(outcomes) => outcomes.flatMap((each) => (each.status === 'failure' ? [each.error] : []))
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
				result: await sendAt(chainId, pin, (at, block) =>
					block
						? balanceAt(config, address, chainId, at, block)
						: sendGetBalance(config, asked as typeof parameters)
				)
			}
		]
	);
	return answer!;
}

const GET_ETH_BALANCE = [
	{
		type: 'function',
		name: 'getEthBalance',
		stateMutability: 'view',
		inputs: [{ name: 'addr', type: 'address' }],
		outputs: [{ name: 'balance', type: 'uint256' }]
	}
] as const;

// An account's balance at the pin's block. wagmi's own names a block by its
// number or a tag, so the hash is named here: through Multicall3 where the
// client batches through it (as viem reads a balance there), and by viem's
// own read otherwise. With no client to read through, wagmi's is asked at
// the number
async function balanceAt(
	config: Config,
	address: Address,
	chainId: number,
	at: AtBlock,
	block: Block
): Promise<GetBalanceReturnType> {
	const multicall = multicallOf(config, chainId);
	const { client } = multicall;
	if (!client) return sendGetBalance(config, { address, chainId, blockNumber: block.number });
	const value = multicall.aggregates
		? ((await sendOne(
				config,
				{
					abi: GET_ETH_BALANCE,
					address: multicall.address!,
					functionName: 'getEthBalance',
					args: [address],
					chainId
				},
				at
			)) as bigint)
		: await getBalanceOf(client, { address, ...at } as Parameters<typeof getBalanceOf>[1]);
	const chain = config.chains.find((each) => each.id === chainId) ?? client.chain;
	return { decimals: chain.nativeCurrency.decimals, symbol: chain.nativeCurrency.symbol, value };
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
			result: await sendAt(call.chainId, pin, (at) =>
				sendSimulateContract(config, { ...call, ...at } as Parameters<
					typeof sendSimulateContract
				>[1])
			)
		}
	]);
	return answer!;
}) as typeof sendSimulateContract;

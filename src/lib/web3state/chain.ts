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
import { config as settings } from './config.js';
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
	blockHash: Hex;
	requireCanonical: true;
}

// The Multicall3 the chain's client batches calls through, where it does:
// `through` is its address when a call sent as a batch is merged with the
// others of its tick, and `none` says the chain has no Multicall3 to send a
// batch through. With no client to ask (a chain wagmi was not given) neither
// is said
function multicallOf(config: Config, chainId: number) {
	const client = getClient(config, { chainId } as Parameters<typeof getClient>[1]);
	const address: Address | undefined = client?.chain?.contracts?.multicall3?.address;
	return {
		client,
		through: client?.batch?.multicall ? address : undefined,
		none: client !== undefined && address === undefined
	};
}

// How a read made at the pin goes out. One function says it for every kind
// of read (`routed`), so what belongs to a route belongs to every read that
// takes it:
// - `merged`: through Multicall3, where the chain's client batches through
//   it. viem puts every such read of the tick and the block in one request;
// - `alone`: a request of its own, which names the block's hash;
// - `each alone`: a batch on a chain with no Multicall3, each of its calls a
//   request of its own that names the hash (wagmi sends such a batch one
//   call at a time itself, and drops the hash as it does);
// - `at the number`: a balance with no client to read through, by wagmi's
//   own read, which names a block by its number or a tag and drops a hash.
type Route = 'merged' | 'alone' | 'each alone' | 'at the number';

const GET_BLOCK_NUMBER = [
	{
		type: 'function',
		name: 'getBlockNumber',
		stateMutability: 'view',
		inputs: [],
		outputs: [{ name: 'blockNumber', type: 'uint256' }]
	}
] as const;

// Until the tick is over: viem sends the reads it merged when its own timer
// of no delay fires
const TICK_MS = 0;

// The confirmations in progress, by pin: one for the merged reads of a tick
const confirming = new Map<number, Promise<Error | null>>();
// What a read is failed with when its request was not confirmed
const unconfirmed = new WeakSet<Error>();

/**
 * Whether the request that carries the merged reads of this tick was
 * answered at `block`: null when it was, and what to fail the reads with
 * when it was not, or when the node did not say. A node, or a proxy before
 * it, that ignores the block a call names answers at its own head, and
 * nothing in the answer says so. So one more call rides in the request:
 * Multicall3's `getBlockNumber()`, which says the number of the block it was
 * run at. One for all the merged reads of the tick at the pin, begun with
 * the first of them, so viem puts it in their request. Not asked on a chain
 * whose Multicall3 says another chain's number (`confirmsBlock`).
 */
function confirmed(
	config: Config,
	chainId: number,
	multicall: Address,
	pin: Pin,
	block: Block,
	at: AtBlock
): Promise<Error | null> {
	if (settings.chain.confirmsBlock?.(chainId) === false) return Promise.resolve(null);
	let confirmation = confirming.get(pin.serial);
	if (!confirmation) {
		confirmation = (
			sendReadContracts(config, {
				...at,
				chainId,
				allowFailure: false,
				contracts: [{ abi: GET_BLOCK_NUMBER, address: multicall, functionName: 'getBlockNumber' }]
			} as ReadContractsParameters<
				readonly ContractFunctionParameters[],
				boolean,
				Config
			>) as Promise<[bigint]>
		)
			.then(([number]) =>
				number === block.number
					? null
					: new Error(
							`The node answered at block ${number}, where it was asked at block ${block.number}`
						)
			)
			.catch(
				(thrown: unknown) =>
					new Error('The node did not say which block it answered at', { cause: thrown })
			)
			.then((failure) => {
				if (failure) unconfirmed.add(failure);
				return failure;
			});
		confirming.set(pin.serial, confirmation);
		setTimeout(() => confirming.delete(pin.serial), TICK_MS);
	}
	return confirmation;
}

// A read, as one of the layer's four functions was asked for it
type Read =
	| { kind: 'call' | 'simulation'; chainId: number; call: ContractFunctionParameters & CallScope }
	| {
			kind: 'batch';
			chainId: number;
			// What the batch names beside its calls: the chain, who it is read as
			scope: CallScope;
			contracts: readonly ContractFunctionParameters[];
	  }
	| { kind: 'balance'; chainId: number; address: Address };

// What a read may name and still go out through Multicall3 with the tick's
// other reads: its calls and its chain. viem merges a call into its batch
// only when the call names nothing else, and sends one that names who makes
// it, or a value, as a request of its own, which carries no confirmation
// (on the live RPC, 2026-12-02, a batch that named an account went out so)
const MERGEABLE = new Set(['abi', 'address', 'functionName', 'args', 'chainId']);

/** Whether a read made of `parts` (a call; a batch's scope and its calls) goes out merged: the one test of it */
function mergeable(...parts: readonly object[]): boolean {
	return parts.every((part) =>
		Object.entries(part).every(([key, value]) => value === undefined || MERGEABLE.has(key))
	);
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

const outcomeOf = <T>(sent: Promise<T>): Promise<CallOutcome<T>> =>
	sent.then(
		(result) => ({ status: 'success' as const, result }),
		(error: Error) => ({ status: 'failure' as const, error })
	);

// A batch sent call by call, each naming the block `at` says, or the one the
// batch names itself: on a chain with no Multicall3 wagmi's `readContracts`
// falls back to single reads and drops a hash
function eachAlone(
	config: Config,
	scope: CallScope,
	contracts: readonly ContractFunctionParameters[],
	at: AtBlock | Record<string, never>
): Promise<CallOutcome<unknown>[]> {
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

/** The route `read` takes at the pin, and how it is sent there */
function routed(
	config: Config,
	read: Read,
	pin: Pin
): { route: Route; send: (at: AtBlock, block: Block) => Promise<unknown> } {
	const { chainId } = read;
	const multicall = multicallOf(config, chainId);
	// The merged route, made here and nowhere else: whatever is sent by it is
	// handed on only when the request it went out in is confirmed to have
	// been answered at the block. Not so, the answer is of another block
	// whatever it says, a revert too
	const merged = (through: Address, own: (at: AtBlock) => Promise<unknown>) => ({
		route: 'merged' as const,
		send: async (at: AtBlock, block: Block) => {
			const confirmation = confirmed(config, chainId, through, pin, block, at);
			const [ended, failure] = await Promise.all([
				own(at).then(
					(value) => ({ value }),
					(thrown: unknown) => ({ thrown })
				),
				confirmation
			]);
			if (failure) throw failure;
			if ('thrown' in ended) throw ended.thrown;
			return ended.value;
		}
	});
	// A batch through wagmi, each call with its own outcome
	const batch = (scope: CallScope, contracts: readonly ContractFunctionParameters[], at: AtBlock) =>
		sendReadContracts(config, {
			...scope,
			...at,
			chainId,
			allowFailure: true,
			contracts
		} as ReadContractsParameters<
			readonly ContractFunctionParameters[],
			boolean,
			Config
		>) as Promise<CallOutcome<unknown>[]>;
	// One call as a batch of one, which viem merges with the tick's others,
	// where it puts a single call that names a hash in no batch of its own
	const one = async (contract: ContractFunctionParameters, at: AtBlock) => {
		const [outcome] = await batch({}, [contract], at);
		if (!outcome || outcome.status === 'failure') {
			throw outcome?.error ?? new Error('The batch brought no answer for its call');
		}
		return outcome.result;
	};

	switch (read.kind) {
		case 'call': {
			const { call } = read;
			if (multicall.through && mergeable(call)) {
				const { chainId: _, ...contract } = call;
				return merged(multicall.through, (at) => one(contract, at));
			}
			return {
				route: 'alone',
				send: (at) =>
					sendReadContract(config, { ...call, ...at } as unknown as ReadContractParameters)
			};
		}
		case 'batch': {
			const { scope, contracts } = read;
			if (multicall.none) {
				return { route: 'each alone', send: (at) => eachAlone(config, scope, contracts, at) };
			}
			if (multicall.through && mergeable(scope, ...contracts))
				return merged(multicall.through, (at) => batch(scope, contracts, at));
			return { route: 'alone', send: (at) => batch(scope, contracts, at) };
		}
		case 'balance': {
			const { address } = read;
			const { client, through } = multicall;
			if (!client) {
				return {
					route: 'at the number',
					send: (_at, block) =>
						sendGetBalance(config, { address, chainId, blockNumber: block.number })
				};
			}
			const { nativeCurrency } = config.chains.find((each) => each.id === chainId) ?? client.chain;
			const balance = (value: bigint): GetBalanceReturnType => ({
				decimals: nativeCurrency.decimals,
				symbol: nativeCurrency.symbol,
				value
			});
			if (through) {
				// As viem reads a balance where it batches: Multicall3's own
				const contract = {
					abi: GET_ETH_BALANCE,
					address: through,
					functionName: 'getEthBalance',
					args: [address]
				};
				return merged(through, async (at) => balance((await one(contract, at)) as bigint));
			}
			return {
				route: 'alone',
				send: async (at) =>
					balance(
						await getBalanceOf(client, { address, ...at } as Parameters<typeof getBalanceOf>[1])
					)
			};
		}
		case 'simulation':
			return {
				route: 'alone',
				send: (at) =>
					sendSimulateContract(config, { ...read.call, ...at } as Parameters<
						typeof sendSimulateContract
					>[1])
			};
	}
}

/**
 * Sends `read` at `pin`'s block by the route it takes there (`asAsked`, with
 * no pin: it names a block of its own), and again while the node that
 * answers does not hold that block yet, or does not count it part of the
 * chain yet. `failures` are what the calls of a batch failed with, which
 * fail one by one. A node that still says the block is not part of the chain
 * when the waits are over is believed: the block left the chain, the head is
 * asked for anew, and the read has failed with what the node said. A request
 * of merged reads that was answered at another block is asked again as well,
 * and has failed when it still is.
 */
async function sendAt<T>(
	config: Config,
	pin: Pin | null,
	read: Read,
	asAsked: () => Promise<T>,
	failures: (ended: T) => unknown[] = () => []
): Promise<T> {
	if (!pin) return asAsked();
	const block = await pin.block;
	const at: AtBlock = { blockHash: block.hash, requireCanonical: true };
	const { send } = routed(config, read, pin);
	for (let waits = 0; ; waits++) {
		let failed: unknown[];
		let ended: { value: T } | { thrown: unknown };
		try {
			const value = (await send(at, block)) as T;
			ended = { value };
			failed = failures(value);
		} catch (thrown) {
			ended = { thrown };
			failed = [thrown];
		}
		const left = failed.some((each) => says(each, BLOCK_LEFT));
		const again =
			left ||
			failed.some((each) => says(each, BLOCK_NOT_HELD)) ||
			// Answered at another block: the node is asked again like one that
			// lacks the block
			failed.some((each) => each instanceof Error && unconfirmed.has(each));
		if (!again || waits === BLOCK_WAITS) {
			if (left) blockLeft(read.chainId, block);
			if ('thrown' in ended) throw ended.thrown;
			return ended.value;
		}
		await new Promise((resolve) => setTimeout(resolve, BLOCK_WAIT_MS));
	}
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
	type Answer = ReadContractReturnType<abi, functionName, args>;
	const call = onChain(parameters as unknown as ContractFunctionParameters & CallScope);
	const pin = pinOf(config, call);
	const [answer] = shareCalls<Answer>([callKey(call, call, pin)], async () => [
		{
			status: 'success',
			result: await sendAt<Answer>(
				config,
				pin,
				{ kind: 'call', chainId: call.chainId, call },
				() => sendReadContract(config, call as unknown as ReadContractParameters) as Promise<Answer>
			)
		}
	]);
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
	const asked = onChain(
		parameters as unknown as {
			contracts: readonly ContractFunctionParameters[];
			allowFailure?: boolean;
		} & CallScope
	);
	const { contracts: all, allowFailure = true, ...scope } = asked;
	// With no call to make, no head is asked for
	const pin = all.length > 0 ? pinOf(config, scope) : null;
	const answers = shareCalls<unknown>(
		all.map((call) => callKey(call, scope, pin)),
		async (unanswered) => {
			// Each call's own outcome is asked for, whatever the batch allows:
			// sent as one that allows none, a single revert would be the answer
			// to every call of it, for whoever else joined one as well
			const contracts = unanswered.map((index) => all[index]!);
			return sendAt<CallOutcome<unknown>[]>(
				config,
				pin,
				{ kind: 'batch', chainId: scope.chainId, scope, contracts },
				() =>
					multicallOf(config, scope.chainId).none
						? eachAlone(config, scope, contracts, {})
						: (sendReadContracts(config, {
								...scope,
								allowFailure: true,
								contracts
							} as ReadContractsParameters<
								readonly ContractFunctionParameters[],
								boolean,
								config
							>) as Promise<CallOutcome<unknown>[]>),
				(outcomes) => outcomes.flatMap((each) => (each.status === 'failure' ? [each.error] : []))
			).catch((thrown: unknown) => {
				if (typeof thrown === 'object' && thrown !== null) failedBatches.add(thrown);
				throw thrown;
			});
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
				result: await sendAt<GetBalanceReturnType>(
					config,
					pin,
					{ kind: 'balance', chainId, address },
					() => sendGetBalance(config, asked as typeof parameters)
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
			result: await sendAt<unknown>(
				config,
				pin,
				{ kind: 'simulation', chainId: call.chainId, call },
				() => sendSimulateContract(config, call as Parameters<typeof sendSimulateContract>[1])
			)
		}
	]);
	return answer!;
}) as typeof sendSimulateContract;

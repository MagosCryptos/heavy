// Reads of the chain, in viem's own shapes without its client (the layer is
// told a wagmi config, once, and reads through the client it holds for the
// chain: config.ts), and with the chain to read named beside the call where
// it is not the one the app reads (`chainId`). Answered by the call: the same
// call made again before the chain has moved (calls.ts: a block, a
// transaction, the start of a flow) is answered by what the first one read,
// or joins its request. This is the layer's function interface: a reader
// calls these where it would call viem's, so the value a page shows
// (`Web3Value`) and a flow that calls the reader itself hold the same answer.
//
// A call is everything it names (`callKey`): its contract's address, its
// arguments, and whatever else, known to the layer or not (the chain, a
// block, who makes it, a value, a state override, the code of a contract not
// deployed), and of its ABI the function as declared: which of a name's
// overloads it is, and what its answer is decoded as. So two calls are one
// only where the node is asked the same and the answer is read the same.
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
// Where the chain's client batches through Multicall3, the calls of a tick
// go out in one request, which the layer puts together itself (`mergedCall`)
// so that a call of its own rides in it, which says the block the request
// was answered at. viem merges calls too, and sends what is past its size in
// further requests, without saying which call went in which.

import {
	clientGetBalance,
	clientGetCode,
	clientGetTransactionCount,
	clientMulticall,
	clientReadContract,
	clientSimulateContract
} from './clientActions.js';
import {
	BaseError,
	getAbiItem,
	type Abi,
	type AbiParameter,
	type Account,
	type Address,
	type Chain,
	type Client,
	type ContractFunctionArgs,
	type ContractFunctionName,
	type ContractFunctionParameters,
	type GetBalanceParameters,
	type GetCodeParameters,
	type GetCodeReturnType,
	type Hex,
	type MulticallParameters,
	type MulticallReturnType,
	type ReadContractParameters,
	type ReadContractReturnType,
	type SimulateContractParameters,
	type SimulateContractReturnType
} from './sharedPackages.js';
import { shareCalls, type CallOutcome } from './calls.js';
import { clientOf, config as settings } from './config.js';
import { blockLeft, chainId as chainNow, pinFor, type Block, type Pin } from './position.js';
import { revertOf } from './revert.js';
import { Web3ReadError } from './web3ReadError.js';

// What a request failed with as a whole (the RPC down, another block than the
// one it named), which is thrown to whoever asked for any of its calls: not
// one call's failure, which `allowFailure` hands back
const failedRequests = new WeakSet<object>();

function failedAsRequest(thrown: unknown): boolean {
	// One call's failure is an Error of viem's; anything else was thrown
	return typeof thrown !== 'object' || thrown === null || failedRequests.has(thrown);
}

function noteFailedRequest(thrown: unknown): void {
	if (typeof thrown === 'object' && thrown !== null) failedRequests.add(thrown);
}

// What the layer goes by of what a call names beside the contract's own: the
// chain and the block it is read at, and who it is read as. The rest it
// passes on as it came, and keeps the call by (`callKey`)
interface CallScope {
	account?: unknown;
	blockHash?: string;
	blockNumber?: bigint;
	blockTag?: string;
	chainId?: number;
}

/** The chain a read is of, where it is not the one the app reads: named beside what viem's own takes */
interface OnChain {
	chainId?: number | undefined;
}

// The chain a call is made on: the one it names, or the one the app reads
// now. It is in the key, so the answer kept for a chain is that chain's, and
// it says which client the call goes out through
function onChain<Scope extends { chainId?: number | undefined }>(
	scope: Scope
): Scope & { chainId: number } {
	return { ...scope, chainId: scope.chainId ?? chainNow() };
}

// What is handed to viem of a call or a batch's scope: all of it but the
// chain, which said the client and is no parameter of viem's
function sent<Named extends object>(named: Named): Omit<Named, 'chainId'> {
	const { chainId: _chain, ...rest } = named as Named & { chainId?: number };
	return rest;
}

// The pin a call is made at; none for one that names its own block
function pinOf(scope: CallScope & { chainId: number }): Pin | null {
	const { blockNumber, blockTag, blockHash, chainId } = scope;
	const named = blockNumber !== undefined || blockTag !== undefined || blockHash !== undefined;
	return named ? null : pinFor(chainId);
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

// A node that passes a revert on words it so, whatever reason follows
const REVERT = /revert/i;

/**
 * Whether the node said `what` of the block a read that failed named: the one
 * test of it. Only the node's own words count:
 *
 * - A revert is the contract's answer, whatever its reason reads like: one
 *   viem tells as such (`revertOf`), and one a node words as a revert and
 *   hands no data for.
 * - The message of an error of viem's holds the call itself, its function and
 *   its arguments, so of one of those it is `details` that is tested: what
 *   the node answered with, which viem hands up from the error it wraps.
 *
 * Until 2026-12-24 every message in the failure's causes was tested: a
 * contract that reverted with `unknown block`, and a call with `block not
 * found` for an argument that failed for a rate limit, were asked seven times
 * over 1.5 s, and `not canonical` in either had the head asked for anew.
 */
function nodeSays(thrown: unknown, what: RegExp): boolean {
	if (revertOf(thrown)) return false;
	for (let error = thrown; error instanceof Error; error = error.cause) {
		const said = error instanceof BaseError ? (error.details ?? '') : error.message;
		if (REVERT.test(said)) return false;
		// The details of an error of viem's are those of every error it wraps
		if (error instanceof BaseError || what.test(said)) return what.test(said);
	}
	return false;
}

// How a call names the pin's block
interface AtBlock {
	blockHash: Hex;
	requireCanonical: true;
}

// The Multicall3 a chain's calls are merged through: the client they go out
// through, and its address
interface Merging {
	client: Client;
	chainId: number;
	address: Address;
}

// What a chain's client says of Multicall3: `merging`, where it batches calls
// through it, and `none`, where there is none to send a batch through: the
// chain has none, or had none yet at the block a batch names by its number.
// viem's `multicall` refuses such a batch before it sends anything (the only
// thing it throws for where failures are allowed), and wagmi's `readContracts`,
// which sent a batch until the layer read through viem alone, then read each
// call by itself: the second case was wagmi's to handle, and is the layer's now
function multicallOf(client: Client, chainId: number, blockNumber?: bigint) {
	const multicall3 = client.chain?.contracts?.multicall3;
	const address: Address | undefined = multicall3?.address;
	const merging: Merging | null =
		client.batch?.multicall && address ? { client, chainId, address } : null;
	const deployedLater =
		blockNumber !== undefined &&
		multicall3?.blockCreated !== undefined &&
		blockNumber < BigInt(multicall3.blockCreated);
	return { merging, none: address === undefined || deployedLater };
}

// How a read made at the pin goes out. One function says it for every kind
// of read (`routed`), so what belongs to a route belongs to every read that
// takes it:
// - `merged`: through Multicall3, where the chain's client batches through
//   it, in one request with every such read of the tick at the block;
// - `alone`: a request of its own, which names the block's hash;
// - `each alone`: a batch on a chain with no Multicall3, each of its calls a
//   request of its own that names the hash.
// Until the layer read through viem alone there was a fourth, `at the
// number`, for a chain with no client to read through, by wagmi's own reads:
// a real wagmi config has a client for every chain it was given and throws
// for any other, so only a test's stand-in ever took it.
type Route = 'merged' | 'alone' | 'each alone';

const GET_BLOCK_NUMBER = [
	{
		type: 'function',
		name: 'getBlockNumber',
		stateMutability: 'view',
		inputs: [],
		outputs: [{ name: 'blockNumber', type: 'uint256' }]
	}
] as const;

// The most calls one request carries, beside the one that confirms it: a node
// gives a request only so much gas and time, and a tick may ask for every
// loan of a branch
const CALLS_A_REQUEST = 100;

// Until the tick is over: what is read in one go goes out together
const TICK_MS = 0;

// A request while its calls are gathered, and how each of them ends
interface MergedRequest {
	calls: ContractFunctionParameters[];
	ends: Promise<readonly CallOutcome<unknown>[]>;
}

// The request the calls of this tick are gathered in, by client and block
const gathering = new Map<string, MergedRequest>();

/**
 * How `call` ends, sent through Multicall3 at the block with the others of
 * its tick. Every merged read is made of these, so each of its calls is
 * answered by a request that says which block it was answered at. Rejects
 * when that request failed, or was answered at another block.
 */
async function mergedCall(
	through: Merging,
	block: Block,
	at: AtBlock,
	call: ContractFunctionParameters
): Promise<CallOutcome<unknown>> {
	const key = `${through.client.uid} ${block.hash}`;
	let request = gathering.get(key);
	if (!request || request.calls.length === CALLS_A_REQUEST) {
		const calls: ContractFunctionParameters[] = [];
		const made: MergedRequest = {
			calls,
			ends: new Promise((resolve) => setTimeout(resolve, TICK_MS))
				.then(() => {
					gathering.delete(key);
					return sendMerged(through, calls, block, at);
				})
				.catch((thrown: unknown) => {
					noteFailedRequest(thrown);
					throw thrown;
				})
		};
		gathering.set(key, made);
		request = made;
	}
	const place = request.calls.push(call) - 1;
	const outcome = (await request.ends)[place];
	return (
		outcome ?? {
			status: 'failure',
			error: new Web3ReadError('unanswered', 'The request brought no answer for its call')
		}
	);
}

/**
 * One request of merged calls, and how each of them ended. A node, or a
 * proxy before it, that ignores the block a call names answers at its own
 * head, and nothing in the answer says so. So one more call rides in the
 * request: Multicall3's `getBlockNumber()`, which says the number of the
 * block it was run at. Another number, and nothing the request said is
 * believed, a revert neither: it was of another block. No number, and the
 * request has failed with what that call failed with, which is what every
 * call of a request that could not be sent fails with. Not asked on a chain
 * whose Multicall3 says another chain's number (`confirmsBlock`).
 */
async function sendMerged(
	{ client, chainId, address }: Merging,
	calls: readonly ContractFunctionParameters[],
	block: Block,
	at: AtBlock
): Promise<readonly CallOutcome<unknown>[]> {
	const confirms = settings.chain.confirmsBlock?.(chainId) !== false;
	// Through a client that batches nothing, or viem would merge this request
	// with another, and as one request whatever its size
	const ended = (await clientMulticall({ ...client, batch: undefined }, {
		...at,
		allowFailure: true,
		batchSize: 0,
		contracts: confirms
			? [{ abi: GET_BLOCK_NUMBER, address, functionName: 'getBlockNumber' }, ...calls]
			: calls
	} as Parameters<typeof clientMulticall>[1])) as CallOutcome<unknown>[];
	if (!confirms) return ended;
	const [said, ...answers] = ended;
	if (said?.status !== 'success')
		throw said?.error ?? new Web3ReadError('unanswered', 'The request brought no answer');
	if (said.result === block.number) return answers;
	throw new Web3ReadError(
		'answeredAtAnotherBlock',
		`The node answered at block ${said.result}, where it was asked at block ${block.number}`
	);
}

// A read, as one of the layer's functions was asked for it
type Read =
	| { kind: 'call' | 'simulation'; chainId: number; call: ContractFunctionParameters & CallScope }
	| {
			kind: 'batch';
			chainId: number;
			// What the batch names beside its calls, and the chain these are of
			scope: CallScope & { chainId: number };
			contracts: readonly ContractFunctionParameters[];
	  }
	| { kind: 'balance' | 'nonce' | 'code'; chainId: number; address: Address };

// What a read may name and still go out through Multicall3 with the tick's
// other reads: its calls and its chain. Multicall3 is who makes the calls it
// is handed, and pays for none, so one that names who makes it, or a value,
// is a request of its own, whose block nothing confirms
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
// batch names itself: on a chain with no Multicall3 there is nothing to send
// it through as one
function eachAlone(
	client: Client,
	scope: CallScope & { chainId: number },
	contracts: readonly ContractFunctionParameters[],
	at: AtBlock | Record<string, never>
): Promise<CallOutcome<unknown>[]> {
	return Promise.all(
		contracts.map((contract) =>
			outcomeOf(
				clientReadContract(client, {
					...sent(scope),
					...sent(contract),
					...at
				} as unknown as ReadContractParameters)
			)
		)
	);
}

// A batch sent as itself, through viem's `multicall` on the chain's client,
// each call with its own outcome
function batchAlone(
	client: Client,
	scope: CallScope & { chainId: number },
	contracts: readonly ContractFunctionParameters[],
	at: AtBlock | Record<string, never>
): Promise<CallOutcome<unknown>[]> {
	return clientMulticall(client, {
		...sent(scope),
		...at,
		allowFailure: true,
		contracts: contracts.map(sent)
	} as unknown as MulticallParameters) as Promise<CallOutcome<unknown>[]>;
}

// What a read of one call hands on: its call's answer, or its failure
function onlyAnswer([outcome]: readonly CallOutcome<unknown>[]): unknown {
	if (outcome?.status === 'success') return outcome.result;
	throw outcome?.error ?? new Web3ReadError('unanswered', 'The read made no call');
}

/** The route `read` takes at the pin, and how it is sent there */
function routed(
	client: Client,
	read: Read
): {
	route: Route;
	send: (at: AtBlock, block: Block) => Promise<unknown>;
} {
	const { chainId } = read;
	const { merging, none } = multicallOf(client, chainId);
	// `answer` is what the read makes of how its calls ended
	const merged = (
		through: Merging,
		contracts: readonly ContractFunctionParameters[],
		answer: (outcomes: readonly CallOutcome<unknown>[]) => unknown
	) => ({
		route: 'merged' as const,
		send: async (at: AtBlock, block: Block) =>
			answer(
				await Promise.all(contracts.map((contract) => mergedCall(through, block, at, contract)))
			)
	});

	switch (read.kind) {
		case 'call': {
			const { call } = read;
			if (merging && mergeable(call)) return merged(merging, [sent(call)], onlyAnswer);
			return {
				route: 'alone',
				send: (at) =>
					clientReadContract(client, { ...sent(call), ...at } as unknown as ReadContractParameters)
			};
		}
		case 'batch': {
			const { scope, contracts } = read;
			if (none) {
				return { route: 'each alone', send: (at) => eachAlone(client, scope, contracts, at) };
			}
			if (merging && mergeable(scope, ...contracts))
				return merged(merging, contracts.map(sent), (outcomes) => outcomes);
			return { route: 'alone', send: (at) => batchAlone(client, scope, contracts, at) };
		}
		case 'balance': {
			const { address } = read;
			if (merging) {
				// As viem reads a balance where it batches: Multicall3's own
				const contract = {
					abi: GET_ETH_BALANCE,
					address: merging.address,
					functionName: 'getEthBalance',
					args: [address]
				};
				return merged(merging, [contract], onlyAnswer);
			}
			return {
				route: 'alone',
				send: (at) => clientGetBalance(client, { address, ...at } as GetBalanceParameters)
			};
		}
		case 'nonce': {
			// No contract can say it, so no other call carries it
			const { address } = read;
			return {
				route: 'alone',
				send: (at) => clientGetTransactionCount(client, { address, ...at })
			};
		}
		case 'code': {
			// Multicall3 has no call that says it, so it is a request of its own
			const { address } = read;
			return { route: 'alone', send: (at) => clientGetCode(client, { address, ...at }) };
		}
		case 'simulation':
			return {
				route: 'alone',
				send: (at) =>
					clientSimulateContract(client, { ...sent(read.call), ...at } as unknown as Parameters<
						typeof clientSimulateContract
					>[1])
			};
	}
}

// Sends `read` at `pin`'s block, or `asAsked` with no pin: it names a block of its own
async function sendAt<T>(
	client: Client,
	pin: Pin | null,
	read: Read,
	asAsked: () => Promise<T>,
	failures?: (ended: T) => unknown[]
): Promise<T> {
	return pin ? sendAtBlock(client, await pin.block, read, failures) : asAsked();
}

/**
 * Sends `read` at `block` by the route it takes there, and again while the
 * node that answers does not hold that block yet, or does not count it part
 * of the chain yet. `failures` are what the calls of a batch failed with,
 * which fail one by one. A node that still says the block is not part of the
 * chain when the waits are over is believed: the block left the chain, the
 * head is asked for anew, and the read has failed with what the node said. A
 * read whose request was answered at another block is asked again as well,
 * and has failed when it still is. One whose request failed for a reason that
 * is no block (the RPC down, a rate limit) is not: it has failed, as it would
 * have on its own.
 */
async function sendAtBlock<T>(
	client: Client,
	block: Block,
	read: Read,
	failures: (ended: T) => unknown[] = () => []
): Promise<T> {
	const at: AtBlock = { blockHash: block.hash, requireCanonical: true };
	const { send } = routed(client, read);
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
		const left = failed.some((each) => nodeSays(each, BLOCK_LEFT));
		const again =
			left ||
			failed.some((each) => nodeSays(each, BLOCK_NOT_HELD)) ||
			// The node is asked again like one that lacks the block
			failed.some(
				(each) => each instanceof Web3ReadError && each.reason === 'answeredAtAnotherBlock'
			);
		if (!again || waits === BLOCK_WAITS) {
			if (left) blockLeft(read.chainId, block);
			if ('thrown' in ended) throw ended.thrown;
			return ended.value;
		}
		await new Promise((resolve) => setTimeout(resolve, BLOCK_WAIT_MS));
	}
}

// A parameter as its ABI declares it: its type, and a tuple by its parts. In
// an answer the parts go by their names too, which the decoded value has for
// its own
function declared(parameter: AbiParameter, named: boolean): string {
	if (!('components' in parameter)) return parameter.type;
	const parts = parameter.components.map(
		(part) => `${named && part.name ? `${part.name} ` : ''}${declared(part, named)}`
	);
	return `(${parts})${parameter.type.slice('tuple'.length)}`;
}

/**
 * The function a call is of, as its ABI declares it: its name, the types it
 * takes, which say which function of that name it is (viem's own choice among
 * overloads, so the one sent), and what it answers with, which is how the
 * answer is decoded. The names of what it takes are no part of it, so two
 * ABIs that declare one function are of one call.
 */
function functionOf(call: { abi?: unknown; functionName: string; args?: unknown }): string {
	let item: ReturnType<typeof getAbiItem>;
	try {
		item = getAbiItem({ abi: call.abi, name: call.functionName, args: call.args } as Parameters<
			typeof getAbiItem
		>[0]);
	} catch {
		// Arguments that fit no one overload: viem says so as the call is sent
	}
	if (item?.type !== 'function') return call.functionName;
	const takes = item.inputs.map((each) => declared(each, false));
	const answers = item.outputs.map((each) => declared(each, true));
	return `${call.functionName}(${takes}) (${answers})`;
}

/**
 * What a call is, which whoever makes the same one is answered by: the one
 * place that says it. **Everything the call names is part of it**, and for a
 * call of a batch what the batch names: the key is made of what is left of
 * the call once its address, function and arguments are taken, not of a list
 * of fields the layer knows, so a field it has never heard of tells two calls
 * apart as well. Of the ABI it holds the function as declared (`functionOf`).
 * Who makes the call is their address. Until
 * 2026-12-24 the key was six named fields, so a call with a state override, a
 * block override, a data suffix or the code of a contract not deployed was
 * answered with what the call without it had read, and a function with what
 * another of its name and arguments had.
 */
function callKey(
	call: { abi?: unknown; address?: string; functionName: string; args?: unknown },
	batch: object | undefined,
	pin: Pin | null
) {
	const { abi: _abi, address, functionName: _name, args, ...own } = call;
	const { account, ...named } = { ...batch, ...own } as { account?: unknown };
	const sender =
		typeof account === 'object' && account !== null && 'address' in account
			? account.address
			: account;
	return ['call', address, functionOf(call), args ?? [], named, { sender, pin: pin?.serial }];
}

/**
 * The client a read of `chainId` goes out through, looked up as the read is
 * made, so it is the one of the config told by then, and handed over when the
 * read is sent. A chain the config was not given fails the read, as whatever
 * else fails one does: a read hands back a promise, and whoever made it is
 * thrown nothing
 */
function clientAsRead(chainId: number): () => Client {
	try {
		const client = clientOf(chainId);
		return () => client;
	} catch (error) {
		return () => {
			throw error;
		};
	}
}

/** viem's `readContract` without its client, on the chain it names or the one the app reads, answered by the call */
export function readContract<
	const abi extends Abi | readonly unknown[],
	functionName extends ContractFunctionName<abi, 'pure' | 'view'>,
	const args extends ContractFunctionArgs<abi, 'pure' | 'view', functionName>
>(
	parameters: ReadContractParameters<abi, functionName, args> & OnChain
): Promise<ReadContractReturnType<abi, functionName, args>> {
	type Answer = ReadContractReturnType<abi, functionName, args>;
	const call = onChain(parameters as unknown as ContractFunctionParameters & CallScope);
	const client = clientAsRead(call.chainId);
	const pin = pinOf(call);
	const [answer] = shareCalls<Answer>([callKey(call, undefined, pin)], async () => [
		{
			status: 'success',
			result: await sendAt<Answer>(
				client(),
				pin,
				{ kind: 'call', chainId: call.chainId, call },
				() =>
					clientReadContract(
						client(),
						sent(call) as unknown as ReadContractParameters
					) as Promise<Answer>
			)
		}
	]);
	return answer!;
}

/**
 * viem's `multicall` by its parameters and its answers, without its client,
 * and the layer's own by name, since it may go out merged with the tick's
 * other reads, as itself, or call by call. Each call is answered on its own: the calls nothing has answered go out in one
 * batch, and the rest are answered by what is held. A call may name a chain
 * of its own (`chainId`), as the batch may for all of them. A reader that
 * allows no failure is thrown that of its first call that failed.
 */
export async function readContracts<
	const contracts extends readonly unknown[],
	allowFailure extends boolean = true
>(
	parameters: MulticallParameters<
		contracts,
		allowFailure,
		{ optional: true; properties: OnChain }
	> &
		OnChain
): Promise<MulticallReturnType<contracts, allowFailure>> {
	const {
		contracts: all,
		allowFailure = true,
		...named
	} = parameters as unknown as {
		contracts: readonly (ContractFunctionParameters & { chainId?: number })[];
		allowFailure?: boolean;
	} & CallScope;
	// Each call is of a chain of its own: the one it names, else the one the
	// batch names, else the one the app reads. Each chain has its pin, and
	// with no call to make no head is asked for
	const chains = new Map<
		number,
		{ scope: CallScope & { chainId: number }; pin: Pin | null; client: Client }
	>();
	const calls = all.map((call) => {
		const scope = onChain({ ...named, chainId: call.chainId ?? named.chainId });
		let chain = chains.get(scope.chainId);
		if (!chain) {
			chain = { scope, pin: pinOf(scope), client: clientOf(scope.chainId) };
			chains.set(scope.chainId, chain);
		}
		return { call, chain };
	});
	const answers = shareCalls<unknown>(
		calls.map(({ call, chain }) => callKey(call, chain.scope, chain.pin)),
		async (unanswered) => {
			// The calls nothing has answered, a request for each chain. Each
			// call's own outcome is asked for, whatever the batch allows: sent
			// as one that allows none, a single revert would be the answer to
			// every call of it, for whoever else joined one as well
			const outcomes: CallOutcome<unknown>[] = [];
			await Promise.all(
				[...chains.values()].map(async (chain) => {
					const { scope, pin, client } = chain;
					const places = unanswered.flatMap((index, place) =>
						calls[index]!.chain === chain ? [place] : []
					);
					if (places.length === 0) return;
					const contracts = places.map((place) => all[unanswered[place]!]!);
					const ended = await sendAt<CallOutcome<unknown>[]>(
						client,
						pin,
						{ kind: 'batch', chainId: scope.chainId, scope, contracts },
						() =>
							multicallOf(client, scope.chainId, scope.blockNumber).none
								? eachAlone(client, scope, contracts, {})
								: batchAlone(client, scope, contracts, {}),
						(each) => each.flatMap((one) => (one.status === 'failure' ? [one.error] : []))
					).catch((thrown: unknown) => {
						// The request failed, which is what each of its calls failed with
						const error = (thrown ??
							new Web3ReadError('unanswered', 'The batch could not be sent')) as Error;
						noteFailedRequest(error);
						return contracts.map(() => ({ status: 'failure' as const, error }));
					});
					for (const [nth, place] of places.entries()) outcomes[place] = ended[nth]!;
				})
			);
			return outcomes;
		}
	);
	const results = allowFailure
		? await Promise.all(
				answers.map((answer) =>
					answer.then(
						(result) => ({ status: 'success' as const, result }),
						(error: Error) => {
							if (failedAsRequest(error)) throw error;
							return { status: 'failure' as const, error };
						}
					)
				)
			)
		: await Promise.all(answers);
	return results as MulticallReturnType<contracts, allowFailure>;
}

/** viem's `getBalance` without its client: what the address holds, in wei, answered by the address */
export function getBalance(parameters: GetBalanceParameters & OnChain): Promise<bigint> {
	const asked = onChain(parameters as GetBalanceParameters & CallScope);
	const client = clientAsRead(asked.chainId);
	const pin = pinOf(asked);
	const { address, ...named } = asked;
	const { chainId } = asked;
	const [answer] = shareCalls<bigint>(
		[['balance', address, named, { pin: pin?.serial }]],
		async () => [
			{
				status: 'success',
				result: await sendAt<bigint>(client(), pin, { kind: 'balance', chainId, address }, () =>
					clientGetBalance(client(), sent(asked) as GetBalanceParameters)
				)
			}
		]
	);
	return answer!;
}

/**
 * viem's `getCode` without its client, answered by the address: the code at it, or undefined with none, at the
 * block the reads are made at. So what a transaction deployed is there for
 * whoever reads after it, where a node asked for `latest` may still answer
 * from the block before.
 */
export function getCode(parameters: GetCodeParameters & OnChain): Promise<GetCodeReturnType> {
	const asked = onChain(parameters as GetCodeParameters & CallScope);
	const client = clientAsRead(asked.chainId);
	const pin = pinOf(asked);
	const { address, ...named } = asked;
	const { chainId } = asked;
	const [answer] = shareCalls<GetCodeReturnType>(
		[['code', address, named, { pin: pin?.serial }]],
		async () => [
			{
				status: 'success',
				result: await sendAt<GetCodeReturnType>(
					client(),
					pin,
					{ kind: 'code', chainId, address },
					() => clientGetCode(client(), sent(asked) as GetCodeParameters)
				)
			}
		]
	);
	return answer!;
}

/**
 * How many of `address`'s transactions the chain has mined, at the block the
 * reads are made at, and that block: what the count of those still waiting
 * goes by (waitingTransactions.ts), so that one is counted as mined once the
 * reads hold what it did, and not before.
 */
export async function minedCount({
	address,
	chainId
}: {
	address: Address;
	chainId: number;
}): Promise<{ count: number; block: Block }> {
	const block = await pinFor(chainId).block;
	return {
		count: await sendAtBlock<number>(clientOf(chainId), block, { kind: 'nonce', chainId, address }),
		block
	};
}

/**
 * A read that has to be made as a simulation, since the function it calls is
 * not a view (one that writes as it answers, and is never sent): viem's
 * `simulateContract` without its client, answered by the call and whoever it
 * is made as. One that names no account is made as whoever signs, where the
 * layer was told who and an account is connected (`configure({ signer })`),
 * and as nobody otherwise: the account is part of the call either way, so
 * whoever asks the same within the block is answered by it. Never the
 * simulation before a send, which must see the chain as it is: that one is
 * the write's own (write.ts).
 */
export function simulateRead<
	const abi extends Abi | readonly unknown[],
	functionName extends ContractFunctionName<abi, 'nonpayable' | 'payable'>,
	const args extends ContractFunctionArgs<abi, 'nonpayable' | 'payable', functionName>
>(
	parameters: SimulateContractParameters<
		abi,
		functionName,
		args,
		Chain | undefined,
		Chain | undefined,
		Account | Address | undefined
	> &
		OnChain
): Promise<
	SimulateContractReturnType<abi, functionName, args, Chain | undefined, Account | undefined>
> {
	type Answer = SimulateContractReturnType<
		abi,
		functionName,
		args,
		Chain | undefined,
		Account | undefined
	>;
	const named = onChain(parameters as unknown as ContractFunctionParameters & CallScope);
	const account = named.account ?? settings.signer?.account() ?? undefined;
	const call = account === undefined ? named : { ...named, account };
	const client = clientAsRead(call.chainId);
	const pin = pinOf(call);
	const [answer] = shareCalls<Answer>(
		[['simulate', ...callKey(call, undefined, pin)]],
		async () => [
			{
				status: 'success',
				result: await sendAt<Answer>(
					client(),
					pin,
					{ kind: 'simulation', chainId: call.chainId, call },
					() =>
						clientSimulateContract(
							client(),
							sent(call) as unknown as Parameters<typeof clientSimulateContract>[1]
						) as unknown as Promise<Answer>
				)
			}
		]
	);
	return answer!;
}

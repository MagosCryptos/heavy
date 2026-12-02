// A node a test scripts, for the real viem and wagmi to ask: a chain of
// blocks, the transactions mined in them, and the ones it holds as waiting.
// It answers the JSON-RPC methods a receipt wait makes, in the node's own
// shapes, and nothing else: what a test did not script, the node does not
// know, as a real one that never heard of a transaction does not.
import type { Address, Hash, Hex } from 'viem';

/** A transaction as whoever sent it knows it */
export interface ScriptedTransaction {
	hash: Hash;
	from: Address;
	nonce: number;
	to: Address;
	input: Hex;
	value: bigint;
}

interface Mined {
	transaction: ScriptedTransaction;
	block: bigint;
	succeeded: boolean;
}

const hex = (value: bigint | number): Hex => `0x${value.toString(16)}`;
const blockHash = (number: bigint): Hash => `0x${number.toString(16).padStart(64, 'b')}`;

export function scriptedNode({
	head: startsAt,
	nonceSlot
}: {
	/** The number of its latest block as the test begins */
	head: bigint;
	/** Whether it answers `eth_getTransactionBySenderAndNonce` (reth and Besu do, geth does not) */
	nonceSlot: boolean;
}) {
	let head = startsAt;
	const waiting = new Map<Hash, ScriptedTransaction>();
	const mined = new Map<Hash, Mined>();
	const asked: string[] = [];
	// While it is down, it answers nothing but its chain and its head
	let down = false;

	const transaction = (sent: ScriptedTransaction, at: Mined | null) => ({
		hash: sent.hash,
		from: sent.from,
		to: sent.to,
		nonce: hex(sent.nonce),
		input: sent.input,
		value: hex(sent.value),
		gas: hex(21_000),
		maxFeePerGas: hex(1),
		maxPriorityFeePerGas: hex(1),
		type: '0x2',
		chainId: '0x1',
		accessList: [],
		blockHash: at ? blockHash(at.block) : null,
		blockNumber: at ? hex(at.block) : null,
		transactionIndex: at ? '0x0' : null
	});

	const block = (number: bigint) => ({
		number: hex(number),
		hash: blockHash(number),
		parentHash: blockHash(number - 1n),
		timestamp: hex(number * 12n),
		gasLimit: hex(30_000_000),
		gasUsed: hex(0),
		transactions: [...mined.values()]
			.filter((each) => each.block === number)
			.map((each) => transaction(each.transaction, each))
	});

	const answers: Record<string, (params: unknown[]) => unknown> = {
		eth_chainId: () => '0x1',
		eth_blockNumber: () => hex(head),
		eth_getTransactionByHash: ([hash]) => {
			const at = mined.get(hash as Hash);
			if (at) return transaction(at.transaction, at);
			const held = waiting.get(hash as Hash);
			return held ? transaction(held, null) : null;
		},
		eth_getTransactionReceipt: ([hash]) => {
			const at = mined.get(hash as Hash);
			if (!at) return null;
			return {
				transactionHash: at.transaction.hash,
				transactionIndex: '0x0',
				blockHash: blockHash(at.block),
				blockNumber: hex(at.block),
				from: at.transaction.from,
				to: at.transaction.to,
				status: at.succeeded ? '0x1' : '0x0',
				cumulativeGasUsed: hex(21_000),
				gasUsed: hex(21_000),
				effectiveGasPrice: hex(1),
				contractAddress: null,
				logs: [],
				logsBloom: `0x${'0'.repeat(512)}`,
				type: '0x2'
			};
		},
		eth_getBlockByNumber: ([number]) => {
			const asked = number === 'latest' ? head : BigInt(number as Hex);
			return asked > head ? null : block(asked);
		},
		eth_getTransactionBySenderAndNonce: ([sender, nonce]) => {
			if (!nonceSlot) {
				throw Object.assign(new Error('the method does not exist'), { code: -32601 });
			}
			const taken = (each: ScriptedTransaction) =>
				each.from.toLowerCase() === (sender as string).toLowerCase() &&
				each.nonce === Number(nonce as Hex);
			const at = [...mined.values()].find((each) => taken(each.transaction));
			if (at) return transaction(at.transaction, at);
			const held = [...waiting.values()].find(taken);
			return held ? transaction(held, null) : null;
		},
		// What wagmi asks after a revert, for its reason: the node has none
		eth_call: () => '0x'
	};

	return {
		/** The JSON-RPC requests it was sent, by method */
		asked,
		/** What viem's `custom` transport sends its requests to */
		async request({ method, params }: { method: string; params?: unknown }): Promise<unknown> {
			asked.push(method);
			if (down && method !== 'eth_chainId' && method !== 'eth_blockNumber')
				throw Object.assign(new Error('the node failed'), { code: -32603 });
			const answer = answers[method];
			if (!answer) throw Object.assign(new Error(`${method} is not scripted`), { code: -32601 });
			return answer((params as unknown[] | undefined) ?? []);
		},
		get head(): bigint {
			return head;
		},
		/** It holds `sent` as waiting: asked for it by hash, it answers */
		hears(sent: ScriptedTransaction): void {
			waiting.set(sent.hash, sent);
		},
		/** It no longer holds the waiting transaction of that hash */
		forgets(hash: Hash): void {
			waiting.delete(hash);
		},
		/** From now on it fails every request but for its chain and its head (`true`), or answers them again */
		fails(failing: boolean): void {
			down = failing;
		},
		/** A block lands with nothing of the test's in it */
		passes(): void {
			head++;
		},
		/** A block lands with `sent` in it; whatever waited at its nonce waits no more */
		mines(sent: ScriptedTransaction, succeeded = true): void {
			head++;
			for (const [hash, held] of waiting) {
				if (held.from === sent.from && held.nonce === sent.nonce) waiting.delete(hash);
			}
			mined.set(sent.hash, { transaction: sent, block: head, succeeded });
		},
		/** Whether another transaction of `sent`'s sender and nonce was mined */
		nonceTakenFrom(sent: ScriptedTransaction): boolean {
			return [...mined.values()].some(
				({ transaction: each }) =>
					each.from === sent.from && each.nonce === sent.nonce && each.hash !== sent.hash
			);
		},
		/** Whether `hash` was mined, and how */
		minedAs(hash: Hash): 'succeeded' | 'reverted' | null {
			const at = mined.get(hash);
			return at ? (at.succeeded ? 'succeeded' : 'reverted') : null;
		}
	};
}

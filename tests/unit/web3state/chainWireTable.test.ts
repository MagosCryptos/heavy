import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { createConfig, type Config } from '@wagmi/core';
import { mainnet } from '@wagmi/core/chains';
import {
	custom,
	decodeFunctionData,
	encodeFunctionResult,
	erc20Abi,
	multicall3Abi,
	zeroAddress,
	type Address,
	type Hex
} from 'viem';
import { getBalance, readContract, readContracts, simulateRead } from '#lib/web3state/chain.js';
import { emptyCache } from '#lib/web3state/testing.svelte.js';
import {
	CLIENTS,
	KINDS,
	NAMED,
	expected,
	type Client,
	type Kind,
	type Named,
	type Sent
} from './chainRouteModel.js';

/**
 * The route table on the wire: each read of the route model is made through
 * the real chain.ts, the real wagmi and the real viem, over a node the test
 * scripts, and what the node was sent must be what the model says: the
 * block each request that carried the read named, whether the head was asked
 * for, and whether the read's block was confirmed, which here means that
 * Multicall3's `getBlockNumber()` rode in every request that carried it.
 * chainRouteTable.test.ts, over mocked wagmi, could only see that a
 * confirmation was sent: a batch that named who makes its calls went out
 * alone, and was counted confirmed (2026-12-02). A chain wagmi was not given
 * can't be read here, so that client is the mocked table's alone.
 */

const PIN = { number: 7n, hash: `0x${'7'.repeat(64)}` as Hex };
const MULTICALL = mainnet.contracts.multicall3.address;
const TOKEN: Address = '0x00000000000000000000000000000000000000aa';
const ALICE: Address = '0x00000000000000000000000000000000000000a1';
const BOB: Address = '0x00000000000000000000000000000000000000b0';
const hex = (value: bigint): Hex => `0x${value.toString(16)}`;

// viem's Multicall3, and the function that says which block it was run at
const MULTICALL_ABI = [
	...multicall3Abi,
	{
		type: 'function',
		name: 'getBlockNumber',
		stateMutability: 'view',
		inputs: [],
		outputs: [{ name: 'blockNumber', type: 'uint256' }]
	}
] as const;

// What a request to the node carried: the calls in it, by name
type Carried = 'balanceOf ALICE' | 'balanceOf BOB' | 'getEthBalance' | 'getBlockNumber';
interface Request {
	method: string;
	block: unknown;
	carries: Carried[];
}

let requests: Request[] = [];

// One call of a contract the node holds, and what it answers it with
function answer(target: Address, data: Hex, carries: Carried[]): Hex {
	if (target.toLowerCase() === MULTICALL.toLowerCase()) {
		const { functionName } = decodeFunctionData({ abi: MULTICALL_ABI, data });
		if (functionName === 'getBlockNumber') {
			carries.push('getBlockNumber');
			return encodeFunctionResult({ abi: MULTICALL_ABI, functionName, result: PIN.number });
		}
		if (functionName === 'getEthBalance') {
			carries.push('getEthBalance');
			return encodeFunctionResult({ abi: MULTICALL_ABI, functionName, result: 5n });
		}
		throw new Error(`Multicall3's ${functionName} is not scripted`);
	}
	const { args } = decodeFunctionData({ abi: erc20Abi, data });
	carries.push(`balanceOf ${(args[0] as Address).toLowerCase() === ALICE ? 'ALICE' : 'BOB'}`);
	return encodeFunctionResult({ abi: erc20Abi, functionName: 'balanceOf', result: 5n });
}

// The node: its chain, its head, a balance, and the calls of the token and
// of Multicall3, one by one or in an aggregate3
const node = {
	async request({ method, params }: { method: string; params?: unknown }): Promise<unknown> {
		const list = (params as unknown[] | undefined) ?? [];
		const carries: Carried[] = [];
		requests.push({ method, block: list[1], carries });
		switch (method) {
			case 'eth_chainId':
				return hex(1n);
			case 'eth_getBlockByNumber':
				return {
					number: hex(PIN.number),
					hash: PIN.hash,
					parentHash: `0x${'6'.repeat(64)}`,
					timestamp: hex(PIN.number * 12n),
					gasLimit: hex(30_000_000n),
					gasUsed: hex(0n),
					transactions: []
				};
			case 'eth_getBalance':
				carries.push('getEthBalance');
				return hex(5n);
			case 'eth_call': {
				const { to, data } = list[0] as { to: Address; data: Hex };
				if (to.toLowerCase() === MULTICALL.toLowerCase()) {
					const decoded = decodeFunctionData({ abi: MULTICALL_ABI, data });
					if (decoded.functionName === 'aggregate3') {
						const calls = decoded.args[0] as readonly { target: Address; callData: Hex }[];
						return encodeFunctionResult({
							abi: multicall3Abi,
							functionName: 'aggregate3',
							result: calls.map((call) => ({
								success: true,
								returnData: answer(call.target, call.callData, carries)
							}))
						});
					}
				}
				return answer(to, data, carries);
			}
		}
		throw Object.assign(new Error(`${method} is not scripted`), { code: -32601 });
	}
};

// The real wagmi config of each client the route model names, but for none
const CONFIG: Record<Exclude<Client, 'none'>, Config> = {
	'batches through Multicall3': createConfig({
		chains: [mainnet],
		transports: { [mainnet.id]: custom(node, { retryCount: 0 }) }
	}),
	'has Multicall3 and batches nothing': createConfig({
		chains: [mainnet],
		batch: { multicall: false },
		transports: { [mainnet.id]: custom(node, { retryCount: 0 }) }
	}),
	'has no Multicall3': createConfig({
		chains: [{ ...mainnet, contracts: {} }],
		transports: { [mainnet.id]: custom(node, { retryCount: 0 }) }
	})
};

const balanceOf = (account: Address) =>
	({ address: TOKEN, abi: erc20Abi, functionName: 'balanceOf', args: [account] }) as const;

// The block a read names itself, and how the node is sent it
const OWN_BLOCK: Record<Exclude<Named, 'no block'>, { asked: object; sent: unknown }> = {
	'its own number': { asked: { blockNumber: 3n }, sent: hex(3n) },
	'its own tag': { asked: { blockTag: 'pending' }, sent: 'pending' },
	'its own hash': {
		asked: { blockHash: `0x${'3'.repeat(64)}` },
		sent: { blockHash: `0x${'3'.repeat(64)}` }
	}
};

function make(config: Config, kind: Kind, block: object): Promise<unknown> {
	switch (kind) {
		case 'a plain call':
			return readContract(config, { ...balanceOf(ALICE), ...block } as never);
		case 'a call that names who makes it':
			return readContract(config, { ...balanceOf(ALICE), account: BOB, ...block } as never);
		case 'a batch of two calls':
			return readContracts(config, {
				contracts: [balanceOf(ALICE), balanceOf(BOB)],
				...block
			} as never);
		case 'a batch of two calls that names who makes them':
			return readContracts(config, {
				contracts: [balanceOf(ALICE), balanceOf(BOB)],
				account: BOB,
				...block
			} as never);
		case 'a balance':
			return getBalance(config, { address: ALICE, ...block } as never);
		// As the app's simulations do: wagmi's needs a connected wallet otherwise
		case 'a simulation':
			return simulateRead(config, {
				...balanceOf(ALICE),
				account: zeroAddress,
				...block
			} as never);
	}
}

// What the node was sent for the read, in the model's words
function onTheWire(named: Named): Pick<Sent, 'names' | 'confirmed' | 'headAsked'> | string {
	const carrying = requests.filter((request) =>
		request.carries.some((call) => call !== 'getBlockNumber')
	);
	if (carrying.length === 0) return 'nothing carried the read';
	const names = new Set(
		carrying.map(({ block }) => {
			if (named !== 'no block') {
				return JSON.stringify(block) === JSON.stringify(OWN_BLOCK[named].sent)
					? 'the block it named'
					: `another block than it named: ${JSON.stringify(block)}`;
			}
			if (JSON.stringify(block) === JSON.stringify({ blockHash: PIN.hash, requireCanonical: true }))
				return "the pin's hash, and to refuse a block that left the chain";
			if (block === hex(PIN.number)) return "the pin's number";
			return `no block of the pin: ${JSON.stringify(block)}`;
		})
	);
	if (names.size !== 1) return `naming ${[...names].join(' and ')}`;
	return {
		names: [...names][0] as Sent['names'],
		// In the same request as the read, every time it was sent
		confirmed: carrying.every((request) => request.carries.includes('getBlockNumber')),
		headAsked: requests.some((request) => request.method === 'eth_getBlockByNumber')
	};
}

const says = (sent: Pick<Sent, 'names' | 'confirmed' | 'headAsked'> | string) =>
	typeof sent === 'string'
		? sent
		: [
				`naming ${sent.names}`,
				sent.confirmed ? 'the block confirmed' : 'the block not confirmed',
				sent.headAsked ? 'the head asked for' : 'no head asked for'
			].join('; ');

describe('the table of how a read of the chain goes out, on the wire', () => {
	beforeEach(() => {
		emptyCache();
		requests = [];
	});

	afterEach(() => {
		emptyCache();
	});

	const cells = (Object.keys(CONFIG) as Exclude<Client, 'none'>[]).flatMap((client) =>
		KINDS.flatMap((kind) =>
			NAMED.flatMap((named) => {
				const sent = expected(client, kind, named);
				return sent ? [{ client, kind, named, sent }] : [];
			})
		)
	);

	it('has a cell for every client wagmi can hold, kind of read and block named', () => {
		expect(CLIENTS.length - 1).toBe(Object.keys(CONFIG).length);
		expect(cells.length).toBe(69);
	});

	it.each(cells)(
		'a client that $client: $kind that names $named',
		async ({ client, kind, named, sent }) => {
			await make(CONFIG[client], kind, named === 'no block' ? {} : OWN_BLOCK[named].asked);

			expect(says(onTheWire(named))).toBe(says(sent));
		}
	);

	// viem merges a call that names a field as undefined: it counts only
	// what is defined
	it('merges a call that names who makes it as undefined, with the confirmation', async () => {
		await readContract(CONFIG['batches through Multicall3'], {
			...balanceOf(ALICE),
			account: undefined
		} as never);

		const carrying = requests.filter((request) => request.carries.length > 0);
		expect(carrying.map((request) => request.carries.toSorted())).toEqual([
			['balanceOf ALICE', 'getBlockNumber']
		]);
	});

	// What rides with a route rides with every read that takes it
	it('sends the merged reads of a tick in one request, with the confirmation in it', async () => {
		const config = CONFIG['batches through Multicall3'];
		await Promise.all(
			(['a plain call', 'a batch of two calls', 'a balance'] as const).map((kind) =>
				make(config, kind, {})
			)
		);

		const carrying = requests.filter((request) => request.carries.length > 0);
		expect(carrying.map((request) => request.carries.toSorted())).toEqual([
			['balanceOf ALICE', 'balanceOf BOB', 'getBlockNumber', 'getEthBalance']
		]);
	});
});

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import type { Config } from '@wagmi/core';
import { erc20Abi, zeroAddress } from 'viem';

const { sent, PIN } = vi.hoisted(() => ({
	// The head as the chain reports it: what every read that names no block is made at
	PIN: { number: 7n, hash: `0x${'7'.repeat(64)}` as `0x${string}` },
	sent: {
		getBlock: vi.fn(),
		getClient: vi.fn((): unknown => undefined),
		readContract: vi.fn(),
		readContracts: vi.fn(),
		getBalance: vi.fn(),
		simulateContract: vi.fn(),
		balanceOf: vi.fn()
	}
}));

vi.mock('@wagmi/core', () => sent);
vi.mock('viem/actions', () => ({ getBalance: sent.balanceOf }));

import { getBalance, readContract, readContracts, simulateRead } from '#lib/web3state/chain.js';
import { config as settings, configure } from '#lib/web3state/config.js';
import { emptyCache } from '#lib/web3state/testing.svelte.js';
import {
	CLIENTS,
	KINDS,
	NAMED,
	expected,
	route,
	says,
	type By,
	type Client,
	type Kind,
	type Named,
	type Sent
} from './chainRouteModel.js';

/**
 * The table of how a read of the chain goes out: every kind of read, through
 * every kind of client, naming a block of its own or none, is made through
 * the real chain.ts, and what was sent for it must be what the model says
 * (chainRouteModel.ts): through which function, how many times, naming which
 * block, and whether the block it was answered at was confirmed. The second
 * table is what a confirmation does with each thing a node can answer it.
 */

const config = { chains: [] } as unknown as Config;
const TOKEN = '0x00000000000000000000000000000000000000aa';
const ALICE = '0xAbCdEf0123456789aBcDeF0123456789AbCdEf01';
const BOB = '0x00000000000000000000000000000000000000b0';
const MULTICALL = '0xcA11bde05977b3631167028862bE2a173976CA11';

const chain = { id: 1, nativeCurrency: { decimals: 18, symbol: 'ETH' } };
const CLIENT: Record<Client, unknown> = {
	'batches through Multicall3': {
		chain: { ...chain, contracts: { multicall3: { address: MULTICALL } } },
		batch: { multicall: true }
	},
	'has Multicall3 and batches nothing': {
		chain: { ...chain, contracts: { multicall3: { address: MULTICALL } } }
	},
	'has no Multicall3': { chain },
	none: undefined
};

const balanceOf = (account: `0x${string}`) =>
	({ address: TOKEN, abi: erc20Abi, functionName: 'balanceOf', args: [account] }) as const;

// The block a read names itself
const OWN_BLOCK: Record<Exclude<Named, 'no block'>, Record<string, unknown>> = {
	'its own number': { blockNumber: 3n },
	'its own tag': { blockTag: 'pending' },
	'its own hash': { blockHash: `0x${'3'.repeat(64)}` }
};

// How the node answers the confirmation of each sending of it, in turn (the
// last one for every sending after): the block's number, another, or a failure
type Confirms = 'the block' | 'another block' | 'a failure';
let confirms: Confirms[] = ['the block'];
// What the read itself is answered with
let reverts = false;
const REVERT = new Error('execution reverted');

// What the mocks were sent, a line for each sending
let log: { by: By; parameters: Record<string, unknown>; confirmation: boolean }[] = [];
const record = (by: By, parameters: Record<string, unknown>) => {
	const [first] = (parameters.contracts ?? []) as { functionName?: string }[];
	const confirmation = by === "wagmi's readContracts" && first?.functionName === 'getBlockNumber';
	log.push({ by, parameters, confirmation });
	return confirmation;
};

function answer() {
	sent.getBlock.mockImplementation(async () => PIN);
	sent.readContract.mockImplementation(async (_config, parameters) => {
		record("wagmi's readContract", parameters);
		if (reverts) throw REVERT;
		return 5n;
	});
	sent.readContracts.mockImplementation(async (_config, parameters) => {
		if (record("wagmi's readContracts", parameters)) {
			const asked = log.filter((each) => each.confirmation).length;
			const says = confirms[Math.min(asked, confirms.length) - 1]!;
			if (says === 'a failure') throw new Error('The request failed');
			return [says === 'the block' ? PIN.number : PIN.number + 1n];
		}
		return (parameters.contracts as unknown[]).map(() =>
			reverts ? { status: 'failure', error: REVERT } : { status: 'success', result: 5n }
		);
	});
	sent.getBalance.mockImplementation(async (_config, parameters) => {
		record("wagmi's getBalance", parameters);
		return { decimals: 18, symbol: 'ETH', value: 5n };
	});
	sent.balanceOf.mockImplementation(async (_client, parameters) => {
		record("viem's getBalance", parameters);
		return 5n;
	});
	sent.simulateContract.mockImplementation(async (_config, parameters) => {
		record("wagmi's simulateContract", parameters);
		return { result: 5n };
	});
}

// The read of `kind`, made through the layer, naming `block` if any
function make(kind: Kind, block: Record<string, unknown> = {}): Promise<unknown> {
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

// What was sent for the read, as the model says it
function wasSent(named: Named): Sent | string {
	const sendings = log.filter((each) => !each.confirmation);
	const by = new Set(sendings.map((each) => each.by));
	if (by.size !== 1) return `sent through ${[...by].join(' and ') || 'nothing'}`;
	const names = new Set(
		sendings.map(({ parameters }) => {
			const { blockHash, blockNumber, blockTag, requireCanonical } = parameters;
			if (named !== 'no block') {
				const [name, value] = Object.entries(OWN_BLOCK[named])[0]!;
				return parameters[name] === value && requireCanonical === undefined
					? 'the block it named'
					: 'another block than it named';
			}
			if (blockHash === PIN.hash && requireCanonical === true && blockNumber === undefined)
				return "the pin's hash, and to refuse a block that left the chain";
			if (blockNumber === PIN.number && blockHash === undefined && blockTag === undefined)
				return "the pin's number";
			return 'no block of the pin';
		})
	);
	if (names.size !== 1) return `naming ${[...names].join(' and ')}`;
	const confirmations = log.filter((each) => each.confirmation);
	// A confirmation is of the same block, in the same words
	const confirmed = confirmations.every(
		({ parameters }) => parameters.blockHash === PIN.hash && parameters.requireCanonical === true
	);
	if (!confirmed) return 'confirmed at another block than the read';
	return {
		by: [...by][0]!,
		times: sendings.length,
		names: [...names][0] as Sent['names'],
		confirmed: confirmations.length > 0,
		headAsked: sent.getBlock.mock.calls.length > 0
	};
}

describe('the table of how a read of the chain goes out', () => {
	const chainBefore = settings.chain;

	beforeEach(() => {
		vi.clearAllMocks();
		log = [];
		confirms = ['the block'];
		reverts = false;
		answer();
	});

	afterEach(() => {
		emptyCache();
		configure({ chain: chainBefore });
		vi.useRealTimers();
	});

	const cells = CLIENTS.flatMap((client) =>
		KINDS.flatMap((kind) => NAMED.map((named) => ({ client, kind, named })))
	);

	it('has a cell for every client, kind of read and block named', () => {
		expect(cells.length).toBe(96);
		expect(
			cells.filter((cell) => expected(cell.client, cell.kind, cell.named) === null).length
		).toBe(4);
	});

	it.each(cells.filter((cell) => expected(cell.client, cell.kind, cell.named) !== null))(
		'a client that $client: $kind that names $named',
		async ({ client, kind, named }) => {
			sent.getClient.mockReturnValue(CLIENT[client]);

			await make(kind, named === 'no block' ? {} : OWN_BLOCK[named]);

			const was = wasSent(named);
			expect(typeof was === 'string' ? was : says(was)).toBe(says(expected(client, kind, named)!));
		}
	);

	// What rides with a route rides with every read that takes it: the reads
	// of a tick go out in one request, so one confirmation is theirs
	describe('the confirmation', () => {
		const merged = ['a plain call', 'a batch of two calls', 'a balance'] as const;
		const confirmations = () => log.filter((each) => each.confirmation).length;
		const sendings = () => log.filter((each) => !each.confirmation).length;

		beforeEach(() => {
			sent.getClient.mockReturnValue(CLIENT['batches through Multicall3']);
		});

		it('is one for all the merged reads of a tick', async () => {
			await Promise.all(merged.map((kind) => make(kind)));

			expect(sendings()).toBe(3);
			expect(confirmations()).toBe(1);
			expect(log.find((each) => each.confirmation)!.parameters).toEqual({
				blockHash: PIN.hash,
				requireCanonical: true,
				chainId: 1,
				allowFailure: false,
				contracts: [{ abi: expect.anything(), address: MULTICALL, functionName: 'getBlockNumber' }]
			});
		});

		it('is asked again for the reads of another tick', async () => {
			vi.useFakeTimers();
			await make('a plain call');
			await vi.advanceTimersByTimeAsync(0);

			await make('a balance');

			expect(confirmations()).toBe(2);
		});

		it("is not asked on a chain whose Multicall3 says another chain's block", async () => {
			configure({ chain: { id: () => 1, confirmsBlock: (chainId) => chainId !== 1 } });

			await Promise.all(merged.map((kind) => make(kind)));

			expect(sendings()).toBe(3);
			expect(confirmations()).toBe(0);
		});

		// The chain a read names is the one whose Multicall3 answers it
		it('is asked or not by the chain of the read, whichever chain the app reads', async () => {
			configure({ chain: { id: () => 1, confirmsBlock: (chainId) => chainId !== 5 } });

			await readContract(config, { ...balanceOf(ALICE), chainId: 5 } as never);
			expect(confirmations()).toBe(0);

			configure({ chain: { id: () => 5, confirmsBlock: (chainId) => chainId !== 5 } });
			await readContract(config, { ...balanceOf(BOB), chainId: 1 } as never);
			expect(confirmations()).toBe(1);
			expect(log.find((each) => each.confirmation)!.parameters.chainId).toBe(1);
		});

		it('is asked on the chains the app says nothing of', async () => {
			configure({ chain: { id: () => 1, confirmsBlock: (chainId) => chainId !== 5 } });

			await make('a plain call');

			expect(confirmations()).toBe(1);
		});

		// What a node can answer a confirmation with, by when it comes right:
		// at once, at the second asking, at the seventh and last, or never
		const answers = (['another block', 'a failure'] as const).flatMap((wrong) =>
			([1, 2, 7, Infinity] as const).flatMap((rightAt) =>
				merged.flatMap((kind) =>
					[false, true].flatMap((reverting) =>
						[true, false].map((on) => ({ wrong, rightAt, kind, reverting, on }))
					)
				)
			)
		);

		it.each(answers)(
			'answered $wrong until asking $rightAt, for $kind (the read reverts: $reverting; confirming: $on)',
			async ({ wrong, rightAt, kind, reverting, on }) => {
				vi.useFakeTimers();
				if (!on) configure({ chain: { id: () => 1, confirmsBlock: () => false } });
				confirms =
					rightAt === Infinity
						? [wrong]
						: [...Array<Confirms>(rightAt - 1).fill(wrong), 'the block'];
				reverts = reverting;

				const ended = make(kind).then(
					(value) => ({ value }),
					(thrown: Error) => ({ thrown })
				);
				// Six more askings, a quarter of a second apart, and no seventh
				await vi.advanceTimersByTimeAsync(10_000);
				const result = await ended;

				// The read is asked again as often as its confirmation is
				const askings = on ? Math.min(rightAt, 7) : 1;
				expect(sendings()).toBe(askings);
				expect(confirmations()).toBe(on ? askings : 0);

				const unconfirmed = on && rightAt === Infinity;
				// A balance is a call of Multicall3's here, which fails as any other
				const failsItself = reverting;
				if (unconfirmed) {
					// Whatever the request said, a revert too, it said of another block
					expect('thrown' in result && result.thrown.message).toBe(
						wrong === 'another block'
							? 'The node answered at block 8, where it was asked at block 7'
							: 'The node did not say which block it answered at'
					);
				} else if (failsItself && kind === 'a batch of two calls') {
					// Each call's own failure, as the batch allows
					expect(result).toEqual({
						value: [
							{ status: 'failure', error: REVERT },
							{ status: 'failure', error: REVERT }
						]
					});
				} else if (failsItself) {
					expect(result).toEqual({ thrown: REVERT });
				} else {
					expect('value' in result).toBe(true);
				}
			}
		);

		it('asks again a quarter of a second apart', async () => {
			vi.useFakeTimers();
			confirms = ['another block', 'the block'];

			void make('a plain call');
			await vi.advanceTimersByTimeAsync(249);
			expect(confirmations()).toBe(1);
			await vi.advanceTimersByTimeAsync(1);

			expect(confirmations()).toBe(2);
		});
	});

	it('is printed as chainRouteTable.md says', async () => {
		const lines: string[] = [];
		for (const client of CLIENTS) {
			lines.push(`## A client that ${client === 'none' ? 'wagmi was not given' : client}\n`);
			for (const kind of KINDS)
				for (const named of NAMED) {
					const sending = expected(client, kind, named);
					if (sending === null) continue;
					lines.push(
						`- ${kind} that names ${named}: ${route(client, kind, named)}. ${says(sending)}`
					);
				}
			lines.push('');
		}

		await expect(
			`# How a read of the chain goes out\n\nFor every kind of read the layer makes, through every kind of client wagmi can hold for the chain, naming a block of its own or none: the route it takes (\`merged\`: through Multicall3, in the one request of the tick's reads at that block; \`alone\`: a request of its own; \`each alone\`: each call of a batch a request of its own; \`at the number\`; \`as asked\`: sent as it was asked, at the block it names), the function it goes out through, the block it names, and whether the block it was answered at is confirmed. Only a merged read is: Multicall3 is asked, in the same request, which block it was run at. Printed by \`chainRouteTable.test.ts\` from \`chainRouteModel.ts\`.\n\n${lines.join('\n')}`
		).toMatchFileSnapshot('./chainRouteTable.md');
	});
});

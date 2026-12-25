import { describe, it, expect, beforeEach, vi } from 'vitest';
import { succeeded } from '../../../mocks/wagmiAnswers.js';
import { aBlockLater } from '#lib/web3state/testing.svelte.js';
import type { Address } from '#lib/types/index.js';

const OWNER = '0x00000000000000000000000000000000000000aa' as Address;
const OTHER = '0x00000000000000000000000000000000000000bb' as Address;

// Per branch: the trove's TroveManager status and its NFT owner
let statuses: number[];
let owners: (Address | null)[];
let ownerReads: number[];

beforeEach(() => {
	vi.resetModules();
	statuses = [0, 0, 0];
	owners = [null, null, null];
	ownerReads = [];
	vi.doMock('viem/actions', async (importOriginal) => ({
		...(await importOriginal<typeof import('viem/actions')>()),
		getBlockNumber: async () => 1n,
		getBlock: async () => ({
			number: 1n,
			hash: '0x0000000000000000000000000000000000000000000000000000000000000001'
		}),
		readContract: vi.fn(),
		multicall: vi.fn(
			async (_config, { contracts }: { contracts: { address: string; functionName: string }[] }) =>
				succeeded(
					contracts.map(({ address, functionName }) => {
						const branchId = Number(address.slice(-1));
						if (functionName === 'getTroveStatus') return BigInt(statuses[branchId]!);
						ownerReads.push(branchId);
						if (!owners[branchId]) throw new Error('ERC721NonexistentToken');
						return owners[branchId];
					})
				)
		)
	}));
	vi.doMock('#lib/internals/web3/index.js', () => ({
		wagmiConfig: {},
		BRANCHES: [{ id: 0 }, { id: 1 }, { id: 2 }],
		getBranchContract: (branchId: number, name: string) => ({
			address: `0x${name}${branchId}`,
			abi: []
		})
	}));
});

async function lookup(text: string) {
	const { findTroveById } = await import('#lib/internals/troves/lookup.js');
	return findTroveById(text, OWNER);
}

describe('parseTroveId', () => {
	it.each([
		['0xabc', 0xabcn],
		['  0xABC ', 0xabcn],
		['2748', 2748n],
		[`0x${'f'.repeat(64)}`, 2n ** 256n - 1n]
	])('reads %j', async (text, id) => {
		const { parseTroveId } = await import('#lib/internals/troves/lookup.js');
		expect(parseTroveId(text)).toBe(id);
	});

	it.each(['', '0x', '0', '0x0', 'abc', '1.5', '-1', '0xg1', `0x1${'0'.repeat(64)}`])(
		'refuses %j',
		async (text) => {
			const { parseTroveId } = await import('#lib/internals/troves/lookup.js');
			expect(parseTroveId(text)).toBeNull();
		}
	);
});

describe('findTroveById', () => {
	it('finds the branch whose TroveManager has the live trove the owner holds', async () => {
		statuses[2] = 1;
		owners[2] = OWNER;
		expect(await lookup('0xabc')).toEqual({ kind: 'found', branchId: 2, troveId: 0xabcn });
		expect(ownerReads).toEqual([2]);
	});

	it('finds a zombie trove', async () => {
		statuses[0] = 4;
		owners[0] = OWNER;
		expect(await lookup('0xabc')).toEqual({ kind: 'found', branchId: 0, troveId: 0xabcn });
	});

	// Anyone can top up or repay a trove: a stranger's mustn't be listed
	it('refuses a trove someone else holds', async () => {
		statuses[1] = 1;
		owners[1] = OTHER;
		expect(await lookup('0xabc')).toEqual({ kind: 'notYours' });
	});

	it('tells a closed or liquidated trove from an unknown id', async () => {
		statuses[1] = 3;
		expect(await lookup('0xabc')).toEqual({ kind: 'closed' });
		await aBlockLater();
		statuses[1] = 0;
		expect(await lookup('0xabc')).toEqual({ kind: 'notFound' });
		expect(ownerReads).toEqual([]);
	});

	it('reads nothing for an id that isn’t one', async () => {
		expect(await lookup('my loan')).toEqual({ kind: 'invalid' });
	});
});

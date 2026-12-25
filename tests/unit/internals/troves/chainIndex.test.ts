import { describe, it, expect, beforeEach, vi } from 'vitest';
import { aBlockLater } from '#lib/web3state/testing.svelte.js';
import { getDirectTroveId, getZapperTroveId } from '#lib/internals/troves/ownerIndex.js';
import type { Address } from '#lib/types/index.js';

/**
 * The chain-only trove finder, against a simulated chain: TroveNFT balances
 * and owners, TroveManager statuses, and each branch's sorted list read
 * through MultiTroveGetter.
 */

const OWNER = '0x00000000000000000000000000000000000000aa' as Address;
const OTHER = '0x00000000000000000000000000000000000000bb' as Address;
const NAMES = ['TroveNFT', 'TroveManager', 'SortedTroves', 'LeverageWETHZapper'] as const;
type Name = (typeof NAMES)[number];

const addressOf = (branchId: number, name: Name) =>
	`0x${(0x100 + branchId * 16 + NAMES.indexOf(name)).toString(16).padStart(40, '0')}` as Address;
const MTG = '0x0000000000000000000000000000000000000f00' as Address;
const ACTIVE = 1;
const ZOMBIE = 4;

interface BranchState {
	statuses: Map<bigint, number>;
	owners: Map<bigint, Address>;
	sorted: bigint[];
}

let chain: BranchState[];
let reads: { address: string; functionName: string; args?: readonly unknown[] }[];
let failOwnerOf: Set<bigint>;

function branchOf(address: string): { branchId: number; name: Name } {
	for (let b = 0; b < 3; b++) {
		for (const name of NAMES) if (addressOf(b, name) === address) return { branchId: b, name };
	}
	throw new Error(`unknown contract ${address}`);
}

function call(address: string, functionName: string, args: readonly unknown[] = []): unknown {
	reads.push({ address, functionName, args });
	if (address === MTG) {
		const [branchId, start, count] = args as [bigint, bigint, bigint];
		return chain[Number(branchId)]!.sorted.slice(Number(start), Number(start + count)).map(
			(id) => ({ id })
		);
	}
	const { branchId } = branchOf(address);
	const state = chain[branchId];
	switch (functionName) {
		case 'balanceOf':
			return BigInt([...state!.owners.values()].filter((o) => o === args[0]).length);
		case 'ownerOf': {
			const id = args[0] as bigint;
			const owner = state!.owners.get(id);
			if (!owner || failOwnerOf.has(id)) throw new Error('ERC721NonexistentToken');
			return owner;
		}
		case 'getTroveStatus':
			return state!.statuses.get(args[0] as bigint) ?? 0;
		case 'getSize':
			return BigInt(state!.sorted.length);
	}
	throw new Error(`unexpected read ${functionName}`);
}

function emptyBranch(): BranchState {
	return { statuses: new Map(), owners: new Map(), sorted: [] };
}

/** A trove with an NFT: in the sorted list unless it's a zombie */
function addTrove(branchId: number, id: bigint, owner: Address, status = ACTIVE) {
	const state = chain[branchId];
	state!.statuses.set(id, status);
	state!.owners.set(id, owner);
	if (status === ACTIVE) state!.sorted.push(id);
}

const zapperId = (b: number, i: bigint) =>
	getZapperTroveId(addressOf(b, 'LeverageWETHZapper'), OWNER, i);

async function find() {
	const { findOwnerTroves } = await import('#lib/internals/troves/chainIndex.js');
	return findOwnerTroves(OWNER);
}

const ids = (troves: { branchId: number; troveId: bigint }[]) =>
	troves.map((t) => `${t.branchId}:${t.troveId}`).sort();

beforeEach(() => {
	vi.resetModules();
	chain = [emptyBranch(), emptyBranch(), emptyBranch()];
	reads = [];
	failOwnerOf = new Set();
	vi.doMock('viem/actions', async (importOriginal) => ({
		...(await importOriginal<typeof import('viem/actions')>()),
		getBlockNumber: async () => 1n,
		getBlock: async () => ({
			number: 1n,
			hash: '0x0000000000000000000000000000000000000000000000000000000000000001'
		}),
		readContract: vi.fn(async (_config, { address, functionName, args }) =>
			call(address, functionName, args)
		),
		multicall: vi.fn(async (_config, { contracts, allowFailure = true }) =>
			contracts.map(
				({
					address,
					functionName,
					args
				}: {
					address: string;
					functionName: string;
					args?: readonly unknown[];
				}) => {
					if (!allowFailure) return call(address, functionName, args);
					try {
						return { status: 'success', result: call(address, functionName, args) };
					} catch (error) {
						return { status: 'failure', error };
					}
				}
			)
		)
	}));
	vi.doMock('#lib/internals/web3/index.js', () => ({
		wagmiConfig: {},
		BRANCHES: [{ id: 0 }, { id: 1 }, { id: 2 }],
		getBranchContract: (branchId: number, name: Name) => ({
			address: addressOf(branchId, name),
			abi: []
		}),
		getProtocolContract: () => ({ address: MTG, abi: [] })
	}));
});

describe('findOwnerTroves', () => {
	it('finds zapper and direct opens, zombies included, without reading the sorted list', async () => {
		addTrove(2, zapperId(2, 2n), OWNER);
		addTrove(2, getDirectTroveId(OWNER, 0n), OWNER, ZOMBIE);
		addTrove(2, 777n, OTHER);

		const result = await find();

		expect(ids(result.troves)).toEqual(
			ids([
				{ branchId: 2, troveId: zapperId(2, 2n) },
				{ branchId: 2, troveId: getDirectTroveId(OWNER, 0n) }
			])
		);
		expect(result.missingByBranch).toEqual({ 0: 0, 1: 0, 2: 0 });
		expect(reads.some((r) => r.functionName === 'getSize')).toBe(false);
	});

	it('reads nothing more on a branch where the owner holds no trove', async () => {
		addTrove(1, 5n, OTHER);

		await find();

		const branch1 = reads.filter((r) => r.address !== MTG && branchOf(r.address).branchId === 1);
		expect(branch1.map((r) => r.functionName)).toEqual(['balanceOf']);
	});

	// A trove received by transfer has an id no owner index gives
	it('scans the sorted list when the owner holds more troves than the index scan finds', async () => {
		addTrove(0, zapperId(0, 0n), OWNER);
		addTrove(0, 4242n, OWNER);
		addTrove(0, 99n, OTHER);

		const result = await find();

		expect(ids(result.troves)).toEqual(
			ids([
				{ branchId: 0, troveId: zapperId(0, 0n) },
				{ branchId: 0, troveId: 4242n }
			])
		);
		expect(result.missingByBranch[0]).toBe(0);
	});

	it('leaves out a trove at the owner’s index whose NFT went to someone else', async () => {
		addTrove(2, zapperId(2, 0n), OWNER);
		addTrove(2, zapperId(2, 1n), OTHER);

		const result = await find();

		expect(ids(result.troves)).toEqual(ids([{ branchId: 2, troveId: zapperId(2, 0n) }]));
	});

	it('counts the troves neither scan finds, per branch', async () => {
		// A zombie opened through some other contract: off the list, at no
		// owner index
		addTrove(2, 31337n, OWNER, ZOMBIE);
		addTrove(2, zapperId(2, 3n), OWNER);

		const result = await find();

		expect(ids(result.troves)).toEqual(ids([{ branchId: 2, troveId: zapperId(2, 3n) }]));
		expect(result.missingByBranch).toEqual({ 0: 0, 1: 0, 2: 1 });
	});

	it('reads a long sorted list in chunks of 500', async () => {
		for (let i = 0n; i < 1200n; i++) addTrove(1, 10_000n + i, OTHER);
		addTrove(1, 50_000n, OWNER);

		const result = await find();

		expect(ids(result.troves)).toEqual(['1:50000']);
		const chunks = reads.filter((r) => r.address === MTG).map((r) => (r.args as bigint[])[1]);
		expect(chunks.sort((a, b) => Number(a! - b!))).toEqual([0n, 500n, 1000n]);
	});

	it('skips a trove closed while the list was read, but fails when no owner could be read', async () => {
		addTrove(0, 4242n, OWNER);
		addTrove(0, 99n, OTHER);
		failOwnerOf.add(99n);
		expect(ids((await find()).troves)).toEqual(['0:4242']);

		await aBlockLater();
		failOwnerOf.add(4242n);
		await expect(find()).rejects.toThrow('Failed to read trove owners');
	});
});

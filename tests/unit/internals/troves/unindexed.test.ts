import { describe, it, expect, beforeEach, vi } from 'vitest';
import { succeeded } from 'web3state-svelte/testing/stand-ins';
import type { Trove } from '#lib/internals/graphql/index.js';
import type { LiveRead } from '#lib/internals/troves/live.js';

/**
 * The loans an account holds that the subgraph doesn't list. The chain says
 * how many troves it holds (the TroveNFT balance per branch); a subgraph list
 * short of that is completed from the chain scans.
 */

const OWNER = '0xAbCdEf0123456789aBcDeF0123456789aBcDeF01' as const;
const WAD = 10n ** 18n;

const readContracts = vi.fn();
vi.mock('@wagmi/core', async (importOriginal) => ({
	...(await importOriginal<typeof import('@wagmi/core')>())
}));
vi.mock('viem/actions', async (importOriginal) => ({
	...(await importOriginal<typeof import('viem/actions')>()),
	getBlockNumber: async () => 1n,
	getBlock: async () => ({
		number: 1n,
		hash: '0x0000000000000000000000000000000000000000000000000000000000000001'
	}),
	multicall: async (...args: unknown[]) => succeeded(await readContracts(...args))
}));

const findOwnerTroves = vi.fn();
vi.mock('#lib/internals/troves/chainIndex.js', () => ({
	findOwnerTroves: (...args: unknown[]) => findOwnerTroves(...args)
}));

const readLive = vi.fn();
vi.mock('#lib/internals/troves/live.js', async (importOriginal) => ({
	...(await importOriginal<typeof import('#lib/internals/troves/live.js')>()),
	readLive: (...args: unknown[]) => readLive(...args)
}));

const { findUnindexed } = await import('#lib/internals/troves/unindexed.js');

function indexed(troveId: string, collIndex: number, status: Trove['status'] = 'active'): Trove {
	return {
		id: `${collIndex}:${troveId}`,
		troveId,
		borrower: OWNER.toLowerCase(),
		status,
		collateral: { id: String(collIndex), collIndex },
		deposit: String(2n * WAD),
		debt: String(3000n * WAD),
		stake: '0',
		interestRate: String(5n * 10n ** 16n),
		interestBatch: null,
		createdAt: '1700000000',
		updatedAt: '1700000000',
		closedAt: null,
		mightBeLeveraged: false
	};
}

function read(troveId: bigint, branchId: 0 | 1 | 2): PromiseFulfilledResult<LiveRead> {
	const hex = `0x${troveId.toString(16)}`;
	return {
		status: 'fulfilled',
		value: {
			branchId,
			troveId: hex,
			key: `${branchId}:${hex}`,
			data: {
				entireDebt: 4000n * WAD,
				entireColl: 3n * WAD,
				redistBoldDebtGain: 0n,
				redistCollGain: 0n,
				accruedInterest: 0n,
				recordedDebt: 4000n * WAD,
				annualInterestRate: 5n * 10n ** 16n,
				weightedRecordedDebt: 0n,
				accruedBatchManagementFee: 0n,
				lastInterestRateAdjTime: 0n
			},
			status: 1,
			batchManager: null
		}
	};
}

const owned = (troves: { branchId: 0 | 1 | 2; troveId: bigint }[]) => ({
	troves,
	missingByBranch: { 0: 0, 1: 0, 2: 0 }
});

beforeEach(() => {
	readContracts.mockReset();
	findOwnerTroves.mockReset();
	readLive.mockReset().mockResolvedValue([]);
});

describe('findUnindexed', () => {
	// The common case: nothing to add, and one multicall to know it
	it('does nothing more when the subgraph lists as many live loans as the account holds', async () => {
		readContracts.mockResolvedValue([1n, 0n, 2n]);

		const result = await findUnindexed(OWNER, [
			indexed('0xa1', 0),
			indexed('0xb1', 2),
			indexed('0xb2', 2, 'redeemed')
		]);

		expect(result).toEqual({ rows: [], reads: [], missing: 0 });
		expect(readContracts).toHaveBeenCalledTimes(1);
		expect(findOwnerTroves).not.toHaveBeenCalled();
		expect(readLive).not.toHaveBeenCalled();
	});

	it('asks every branch’s TroveNFT how many the account holds', async () => {
		readContracts.mockResolvedValue([0n, 0n, 0n]);

		await findUnindexed(OWNER, []);

		const { contracts } = readContracts.mock.calls[0]![1] as {
			contracts: { functionName: string; args: unknown[] }[];
		};
		expect(contracts.map((c) => [c.functionName, c.args])).toEqual([
			['balanceOf', [OWNER]],
			['balanceOf', [OWNER]],
			['balanceOf', [OWNER]]
		]);
	});

	// A loan closed or liquidated is no longer held, so it is not one of the
	// "listed" ones the balance is compared with
	it('does not count the subgraph’s closed and liquidated loans as held', async () => {
		readContracts.mockResolvedValue([1n, 0n, 0n]);
		findOwnerTroves.mockResolvedValue(owned([{ branchId: 0, troveId: 0xa2n }]));
		readLive.mockResolvedValue([read(0xa2n, 0)]);

		const result = await findUnindexed(OWNER, [
			indexed('0xa1', 0, 'closed'),
			indexed('0xa3', 0, 'liquidated')
		]);

		expect(result.rows.map((t) => t.troveId)).toEqual(['0xa2']);
	});

	it('adds a loan the chain holds that the subgraph lacks, with its live read', async () => {
		readContracts.mockResolvedValue([2n, 0n, 0n]);
		findOwnerTroves.mockResolvedValue(
			owned([
				{ branchId: 0, troveId: 0xa1n },
				{ branchId: 0, troveId: 0xa2n }
			])
		);
		readLive.mockResolvedValue([read(0xa2n, 0)]);

		const result = await findUnindexed(OWNER, [indexed('0xa1', 0)]);

		// Only the one the subgraph lacks is read
		expect(readLive).toHaveBeenCalledWith([{ branchId: 0, troveId: '0xa2' }]);
		expect(result.missing).toBe(0);
		expect(result.reads.map((r) => r.key)).toEqual(['0:0xa2']);
		expect(result.rows[0]).toMatchObject({
			troveId: '0xa2',
			borrower: OWNER.toLowerCase(),
			status: 'active',
			collateral: { collIndex: 0 },
			// Its first live read stands in for the indexed figures
			debt: String(4000n * WAD),
			deposit: String(3n * WAD)
		});
	});

	// What neither the subgraph nor the scans list, the page says it can't show
	it('counts the loans that no one lists, per branch', async () => {
		readContracts.mockResolvedValue([2n, 1n, 0n]);
		findOwnerTroves.mockResolvedValue(
			owned([
				{ branchId: 0, troveId: 0xa1n },
				{ branchId: 0, troveId: 0xa2n }
			])
		);
		readLive.mockResolvedValue([read(0xa2n, 0)]);

		const result = await findUnindexed(OWNER, [indexed('0xa1', 0)]);

		// Branch 0 is complete now; branch 1 holds one that nothing lists
		expect(result.rows).toHaveLength(1);
		expect(result.missing).toBe(1);
	});

	it('counts a loan the scans found but whose live read failed as missing', async () => {
		readContracts.mockResolvedValue([1n, 0n, 0n]);
		findOwnerTroves.mockResolvedValue(owned([{ branchId: 0, troveId: 0xa2n }]));
		readLive.mockResolvedValue([{ status: 'rejected', reason: new Error('429') }]);

		const result = await findUnindexed(OWNER, []);

		expect(result.rows).toEqual([]);
		expect(result.missing).toBe(1);
	});

	// A loan the user added by its ID stays, while the subgraph lacks it
	it('reads a loan added by hand that the subgraph still lacks, even when the balance is met', async () => {
		readContracts.mockResolvedValue([1n, 0n, 0n]);
		readLive.mockResolvedValue([read(0xa2n, 0)]);

		const result = await findUnindexed(
			OWNER,
			[indexed('0xa1', 0)],
			[{ branchId: 0, troveId: 0xa2n }]
		);

		expect(findOwnerTroves).not.toHaveBeenCalled();
		expect(readLive).toHaveBeenCalledWith([{ branchId: 0, troveId: '0xa2' }]);
		expect(result.rows.map((t) => t.troveId)).toEqual(['0xa2']);
	});

	it('does not read a loan added by hand once the subgraph lists it', async () => {
		readContracts.mockResolvedValue([1n, 0n, 0n]);

		const result = await findUnindexed(
			OWNER,
			[indexed('0xa2', 0)],
			[{ branchId: 0, troveId: 0xa2n }]
		);

		expect(result.rows).toEqual([]);
		expect(readLive).not.toHaveBeenCalled();
	});

	it('throws when the balances can’t be read', async () => {
		readContracts.mockRejectedValue(new Error('rpc down'));

		await expect(findUnindexed(OWNER, [])).rejects.toThrow('rpc down');
	});
});

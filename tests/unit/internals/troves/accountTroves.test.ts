import { describe, it, expect, beforeEach, vi } from 'vitest';
import type { Trove } from '#lib/internals/graphql/index.js';

/**
 * Any account's troves, for the account page. The page used the troves
 * state object, which holds the connected account's: a viewed account there would
 * be what the loan page acts on.
 */

const VIEWED = '0xAbCdEf0123456789aBcDeF0123456789aBcDeF01' as const;
const WAD = 10n ** 18n;

const graphQuery = vi.fn();
vi.mock('#lib/internals/graphql/index.js', async (importOriginal) => ({
	...(await importOriginal<typeof import('#lib/internals/graphql/index.js')>()),
	graphQuery: (...args: unknown[]) => graphQuery(...args)
}));

const getLatestTroveData = vi.fn();
// TroveManager.Status: 1 active, 2 closedByOwner, 3 closedByLiquidation, 4 zombie
const getTroveStatus = vi.fn();
const getTroveBatchManager = vi.fn();
vi.mock('#lib/internals/troves/troveData.js', async (importOriginal) => ({
	...(await importOriginal<typeof import('#lib/internals/troves/troveData.js')>()),
	getLatestTroveData: (...args: unknown[]) => getLatestTroveData(...args),
	getTroveStatus: (...args: unknown[]) => getTroveStatus(...args),
	getTroveBatchManager: (...args: unknown[]) => getTroveBatchManager(...args)
}));

const findOwnerTroves = vi.fn();
vi.mock('#lib/internals/troves/chainIndex.js', () => ({
	findOwnerTroves: (...args: unknown[]) => findOwnerTroves(...args)
}));

// Loans the subgraph lacks, found on the chain; by default there are none
const findUnindexed = vi.fn();
vi.mock('#lib/internals/troves/unindexed.js', () => ({
	findUnindexed: (...args: unknown[]) => findUnindexed(...args)
}));

const { readAccountTroves } = await import('#lib/internals/troves/accountTroves.js');

function live(entireDebt: bigint, entireColl: bigint, rate = 5n * 10n ** 16n) {
	return {
		entireDebt,
		entireColl,
		redistBoldDebtGain: 0n,
		redistCollGain: 0n,
		accruedInterest: 0n,
		recordedDebt: entireDebt,
		annualInterestRate: rate,
		weightedRecordedDebt: 0n,
		accruedBatchManagementFee: 0n,
		lastInterestRateAdjTime: 0n
	};
}

function indexed(troveId: string, collIndex: number, status: Trove['status']): Trove {
	return {
		id: `${collIndex}:${troveId}`,
		troveId,
		borrower: status === 'liquidated' ? '0x0000000000000000000000000000000000000000' : VIEWED,
		status,
		collateral: { id: String(collIndex), collIndex },
		deposit: (2n * WAD).toString(),
		debt: (3000n * WAD).toString(),
		stake: '0',
		interestRate: (4n * 10n ** 16n).toString(),
		interestBatch: null,
		createdAt: '1700000000',
		updatedAt: '1700000000',
		closedAt: status === 'liquidated' ? '1700100000' : null,
		mightBeLeveraged: false
	};
}

beforeEach(() => {
	graphQuery.mockReset();
	getLatestTroveData.mockReset();
	getTroveStatus.mockReset().mockResolvedValue(1);
	getTroveBatchManager.mockReset().mockResolvedValue(null);
	findOwnerTroves.mockReset();
	findUnindexed.mockReset().mockResolvedValue({ rows: [], reads: [], missing: 0 });
	vi.spyOn(console, 'error').mockImplementation(() => {});
});

describe('readAccountTroves', () => {
	it("asks the subgraph for the viewed account's troves and lays the chain's figures over them", async () => {
		graphQuery.mockResolvedValue({
			troves: [indexed('0xa1', 0, 'active'), indexed('0xb2', 1, 'liquidated')]
		});
		getLatestTroveData.mockResolvedValue(live(3100n * WAD, 2n * WAD));
		getTroveStatus.mockResolvedValue(4);

		const result = await readAccountTroves(VIEWED);

		expect(graphQuery).toHaveBeenCalledWith(expect.anything(), {
			borrower: VIEWED.toLowerCase()
		});
		expect(result.source).toBe('subgraph');
		expect(result.unlistedCount).toBe(0);
		const [open, liquidated] = result.troves;
		expect(open).toMatchObject({
			troveId: '0xa1',
			debt: 3100n * WAD,
			isZombie: true,
			figures: 'live'
		});
		// A liquidated trove isn't read live, and keeps its indexed figures
		expect(getLatestTroveData).toHaveBeenCalledTimes(1);
		expect(getLatestTroveData).toHaveBeenCalledWith(0, 0xa1n);
		expect(liquidated).toMatchObject({
			status: 'liquidated',
			debt: 3000n * WAD,
			isZombie: null,
			figures: 'indexed'
		});
	});

	// A subgraph that is not this deployment's can list a loan on a branch the
	// app has no contracts for: it can't be read or acted on, and must not
	// take the account's other loans down with it
	it('leaves out a loan on a branch this deployment lacks, and lists the rest', async () => {
		graphQuery.mockResolvedValue({
			troves: [indexed('0xc3', 5, 'active'), indexed('0xa1', 0, 'active')]
		});
		getLatestTroveData.mockResolvedValue(live(3100n * WAD, 2n * WAD));

		const { troves } = await readAccountTroves(VIEWED);

		expect(troves.map((t) => t.troveId)).toEqual(['0xa1']);
		expect(getLatestTroveData).toHaveBeenCalledTimes(1);
		expect(console.error).toHaveBeenCalledWith(expect.stringContaining('5:0xc3'));
	});

	it('keeps the indexed figures for a trove whose live read fails', async () => {
		graphQuery.mockResolvedValue({ troves: [indexed('0xa1', 0, 'active')] });
		getLatestTroveData.mockRejectedValue(new Error('429'));

		const { troves } = await readAccountTroves(VIEWED);

		expect(troves[0]).toMatchObject({ debt: 3000n * WAD, isZombie: null, figures: 'failed' });
	});

	// A loan opened a minute ago isn't in the subgraph yet
	it('adds the loans the chain holds that the subgraph lacks, with their live figures', async () => {
		graphQuery.mockResolvedValue({ troves: [indexed('0xa1', 0, 'active')] });
		getLatestTroveData.mockResolvedValue(live(3100n * WAD, 2n * WAD));
		const read = {
			branchId: 0 as const,
			troveId: '0xc3',
			key: '0:0xc3',
			data: live(7000n * WAD, 5n * WAD),
			status: 4,
			batchManager: null
		};
		findUnindexed.mockResolvedValue({
			rows: [indexed('0xc3', 0, 'active')],
			reads: [read],
			missing: 1
		});

		const result = await readAccountTroves(VIEWED);

		expect(findUnindexed).toHaveBeenCalledWith(VIEWED, [
			expect.objectContaining({ troveId: '0xa1' })
		]);
		expect(result.source).toBe('subgraph');
		expect(result.unindexedCount).toBe(1);
		expect(result.unlistedCount).toBe(1);
		expect(result.troves.map((t) => t.troveId)).toEqual(['0xa1', '0xc3']);
		expect(result.troves[1]).toMatchObject({
			debt: 7000n * WAD,
			deposit: 5n * WAD,
			isZombie: true,
			figures: 'live'
		});
	});

	it('still lists the subgraph’s loans when the chain can’t be asked', async () => {
		graphQuery.mockResolvedValue({ troves: [indexed('0xa1', 0, 'active')] });
		getLatestTroveData.mockResolvedValue(live(3100n * WAD, 2n * WAD));
		findUnindexed.mockRejectedValue(new Error('rpc down'));

		const result = await readAccountTroves(VIEWED);

		expect(result.troves.map((t) => t.troveId)).toEqual(['0xa1']);
		expect(result.unindexedCount).toBe(0);
		expect(result.unlistedCount).toBe(0);
	});

	it('lists them from the chain when the subgraph fails, counting the ones it missed', async () => {
		graphQuery.mockRejectedValue(new Error('subgraph down'));
		findOwnerTroves.mockResolvedValue({
			troves: [
				{ branchId: 0, troveId: 0xa1n },
				{ branchId: 2, troveId: 0xc3n }
			],
			missingByBranch: { 0: 1, 1: 0, 2: 0 }
		});
		getLatestTroveData.mockImplementation(async (branchId: number) => {
			if (branchId === 2) throw new Error('429');
			return live(1000n * WAD, WAD);
		});

		const result = await readAccountTroves(VIEWED);

		expect(findOwnerTroves).toHaveBeenCalledWith(VIEWED);
		expect(result.source).toBe('chain');
		expect(result.troves).toHaveLength(1);
		expect(result.troves[0]).toMatchObject({ troveId: '0xa1', debt: 1000n * WAD });
		// One the scans missed, and one that couldn't be read
		expect(result.unlistedCount).toBe(2);
	});

	// The account page reads the figures once a block: the subgraph is asked
	// once per account, and the chain for what the loans hold now
	it('reads the figures again from what it listed, without asking the subgraph again', async () => {
		graphQuery.mockResolvedValue({
			troves: [indexed('0xa1', 0, 'active'), indexed('0xb2', 1, 'liquidated')]
		});
		getLatestTroveData.mockResolvedValue(live(3100n * WAD, 2n * WAD));
		const first = await readAccountTroves(VIEWED);

		// A liquidation elsewhere on the branch redistributes debt onto the loan
		getLatestTroveData.mockResolvedValue(live(3400n * WAD, 2n * WAD));
		const again = await readAccountTroves(VIEWED, first.listing);

		expect(graphQuery).toHaveBeenCalledTimes(1);
		expect(again.source).toBe('subgraph');
		expect(again.troves.map((t) => [t.troveId, t.debt, t.figures])).toEqual([
			['0xa1', 3400n * WAD, 'live'],
			['0xb2', 3000n * WAD, 'indexed']
		]);
	});

	// Read once a block: one failed read showed a liquidated loan as the
	// subgraph still lists it, active and with the old debt
	it('keeps a trove’s last read, marked failed, when a re-read of it fails', async () => {
		graphQuery.mockResolvedValue({ troves: [indexed('0xa1', 0, 'active')] });
		getLatestTroveData.mockResolvedValue(live(0n, 0n));
		getTroveStatus.mockResolvedValue(3);
		const first = await readAccountTroves(VIEWED);
		expect(first.troves[0]).toMatchObject({ status: 'liquidated', figures: 'live' });

		getLatestTroveData.mockRejectedValue(new Error('429'));
		const again = await readAccountTroves(VIEWED, first.listing);
		expect(again.troves[0]).toMatchObject({ status: 'liquidated', debt: 0n, figures: 'failed' });

		// And the read after that lands again
		getLatestTroveData.mockResolvedValue(live(0n, 0n));
		const later = await readAccountTroves(VIEWED, again.listing);
		expect(later.troves[0]).toMatchObject({ status: 'liquidated', figures: 'live' });
	});

	it('lists again for an account the listing is not of', async () => {
		graphQuery.mockResolvedValue({ troves: [indexed('0xa1', 0, 'active')] });
		getLatestTroveData.mockResolvedValue(live(3100n * WAD, 2n * WAD));
		const first = await readAccountTroves(VIEWED);

		await readAccountTroves('0x1111111111111111111111111111111111111111', first.listing);

		expect(graphQuery).toHaveBeenCalledTimes(2);
	});

	it('reads a chain listing again without scanning the chain again', async () => {
		graphQuery.mockRejectedValue(new Error('subgraph down'));
		findOwnerTroves.mockResolvedValue({
			troves: [{ branchId: 0, troveId: 0xa1n }],
			missingByBranch: { 0: 0, 1: 0, 2: 0 }
		});
		getLatestTroveData.mockResolvedValue(live(1000n * WAD, WAD));
		const first = await readAccountTroves(VIEWED);

		getLatestTroveData.mockResolvedValue(live(1200n * WAD, WAD));
		const again = await readAccountTroves(VIEWED, first.listing);

		expect(findOwnerTroves).toHaveBeenCalledTimes(1);
		expect(again.source).toBe('chain');
		expect(again.troves[0]).toMatchObject({ troveId: '0xa1', debt: 1200n * WAD });
	});

	// One failed read took the loan off the list and counted it unlisted
	it('keeps a chain-listed trove whose re-read fails, at its last read', async () => {
		graphQuery.mockRejectedValue(new Error('subgraph down'));
		findOwnerTroves.mockResolvedValue({
			troves: [{ branchId: 0, troveId: 0xa1n }],
			missingByBranch: { 0: 0, 1: 0, 2: 0 }
		});
		getLatestTroveData.mockResolvedValue(live(1000n * WAD, WAD));
		const first = await readAccountTroves(VIEWED);

		getLatestTroveData.mockRejectedValue(new Error('429'));
		const again = await readAccountTroves(VIEWED, first.listing);

		expect(again.troves).toHaveLength(1);
		expect(again.troves[0]).toMatchObject({
			troveId: '0xa1',
			debt: 1000n * WAD,
			figures: 'failed'
		});
		expect(again.unlistedCount).toBe(0);
	});

	it("throws the subgraph's error when the chain can't list them either", async () => {
		graphQuery.mockRejectedValue(new Error('subgraph down'));
		findOwnerTroves.mockRejectedValue(new Error('rpc down'));

		await expect(readAccountTroves(VIEWED)).rejects.toThrow('subgraph down');
	});
});

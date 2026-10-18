import { describe, it, expect, vi } from 'vitest';
import type { Trove } from '#lib/graphql/index.js';
import { formatLive, knownBranchTroves, liveKey, type LiveState } from '#lib/troves/live.js';
import type { LatestTroveData } from '#lib/troves/troveData.js';

const WAD = 10n ** 18n;
const MANAGER = '0x2222222222222222222222222222222222222222';

function trove(extra: Partial<Trove> = {}): Trove {
	return {
		id: '1:0x6',
		troveId: '0x6',
		borrower: '0x1111111111111111111111111111111111111111',
		status: 'active',
		collateral: { id: '1', collIndex: 1 },
		deposit: (7n * WAD).toString(),
		debt: (5000n * WAD).toString(),
		stake: '0',
		interestRate: (50n * 10n ** 15n).toString(),
		interestBatch: null,
		createdAt: '1780000000',
		updatedAt: '1791000000',
		closedAt: null,
		mightBeLeveraged: false,
		...extra
	};
}

const nothingRead: LiveState = {
	liveData: {},
	zombieFlags: {},
	closedOnChain: {},
	batchManagers: {},
	liveFailed: {}
};

function liveData(extra: Partial<LatestTroveData> = {}): LatestTroveData {
	return {
		entireDebt: 5120n * WAD,
		entireColl: 71n * 10n ** 17n,
		redistBoldDebtGain: 0n,
		redistCollGain: 0n,
		accruedInterest: 0n,
		recordedDebt: 5000n * WAD,
		annualInterestRate: 61n * 10n ** 15n,
		weightedRecordedDebt: 0n,
		accruedBatchManagementFee: 0n,
		lastInterestRateAdjTime: 1790000000n,
		...extra
	};
}

const KEY = liveKey(1, '0x6');

describe('formatLive: a trove the chain has not been read for', () => {
	it('keeps the subgraph’s figures, and says they are indexed and the rest unknown', () => {
		const formatted = formatLive(trove(), nothingRead);

		expect(formatted).toMatchObject({
			troveId: '0x6',
			collateralIndex: 1,
			collateralSymbol: 'WSTETH',
			status: 'active',
			deposit: 7n * WAD,
			debt: 5000n * WAD,
			interestRate: 50n * 10n ** 15n,
			interestRatePercent: 5,
			isInBatch: false,
			batchManager: null,
			isZombie: null,
			lastInterestRateAdjTime: null,
			figures: 'indexed'
		});
	});

	// The subgraph zeroes a batched trove's own rate: the batch's is the loan's
	it('reports a batched loan at its batch’s rate and manager', () => {
		const batched = trove({
			interestRate: '0',
			interestBatch: {
				id: 'b',
				batchManager: MANAGER,
				debt: '0',
				coll: '0',
				annualInterestRate: (35n * 10n ** 15n).toString(),
				annualManagementFee: '0'
			}
		});

		const formatted = formatLive(batched, nothingRead);
		expect(formatted).toMatchObject({
			interestRate: 35n * 10n ** 15n,
			isInBatch: true,
			batchManager: MANAGER
		});
		expect(formatted.interestRatePercent).toBeCloseTo(3.5, 10);
	});
	it('refuses a trove on a branch this deployment lacks, which knownBranchTroves leaves out first', () => {
		const stranger = trove({ id: '7:0x6', collateral: { id: '7', collIndex: 7 } });

		expect(() => formatLive(stranger, nothingRead)).toThrow(/collateral index 7/);
	});
});

describe('knownBranchTroves', () => {
	it('keeps the rows on the deployment’s branches, in order', () => {
		const rows = [0, 1, 2].map((collIndex) =>
			trove({ id: `${collIndex}:0x6`, collateral: { id: String(collIndex), collIndex } })
		);

		expect(knownBranchTroves(rows)).toEqual(rows);
	});

	it('leaves out, and says it left out, a row on a branch the deployment lacks', () => {
		const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
		const kept = trove({ id: '1:0x6' });
		const stranger = trove({ id: '3:0x9', collateral: { id: '3', collIndex: 3 } });

		expect(knownBranchTroves([stranger, kept])).toEqual([kept]);
		expect(logged).toHaveBeenCalledTimes(1);
		expect(logged.mock.calls[0]![0]).toContain('3:0x9');
		logged.mockRestore();
	});

	it('does not take a negative or fractional index for a branch', () => {
		const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
		const odd = [-1, 0.5, NaN].map((collIndex) =>
			trove({ collateral: { id: String(collIndex), collIndex } })
		);

		expect(knownBranchTroves(odd)).toEqual([]);
		logged.mockRestore();
	});
});

describe('formatLive: what the chain says', () => {
	it('lays the live figures over the indexed ones', () => {
		const formatted = formatLive(trove(), { ...nothingRead, liveData: { [KEY]: liveData() } });

		expect(formatted).toMatchObject({
			debt: 5120n * WAD,
			deposit: 71n * 10n ** 17n,
			interestRate: 61n * 10n ** 15n,
			lastInterestRateAdjTime: 1790000000n,
			figures: 'live'
		});
		expect(formatted.interestRatePercent).toBeCloseTo(6.1, 10);
	});

	it('says the figures are from before when the last read of this loan failed', () => {
		const formatted = formatLive(trove(), {
			...nothingRead,
			liveData: { [KEY]: liveData() },
			liveFailed: { [KEY]: true }
		});

		expect(formatted.figures).toBe('failed');
		// An earlier read's figures are still better than the subgraph's
		expect(formatted.debt).toBe(5120n * WAD);
	});

	it('says the indexed figures are indexed even when the read of this loan failed', () => {
		const formatted = formatLive(trove(), { ...nothingRead, liveFailed: { [KEY]: true } });

		expect(formatted.figures).toBe('failed');
		expect(formatted.debt).toBe(5000n * WAD);
		expect(formatted.lastInterestRateAdjTime).toBeNull();
	});

	it('takes the zombie flag from the chain, either way', () => {
		expect(formatLive(trove(), { ...nothingRead, zombieFlags: { [KEY]: true } }).isZombie).toBe(
			true
		);
		expect(formatLive(trove(), { ...nothingRead, zombieFlags: { [KEY]: false } }).isZombie).toBe(
			false
		);
	});

	it('takes a closure from the chain over the subgraph’s status', () => {
		expect(formatLive(trove(), { ...nothingRead, closedOnChain: { [KEY]: 'closed' } }).status).toBe(
			'closed'
		);
		expect(
			formatLive(trove({ status: 'redeemed' }), {
				...nothingRead,
				closedOnChain: { [KEY]: 'liquidated' }
			}).status
		).toBe('liquidated');
		expect(formatLive(trove({ status: 'redeemed' }), nothingRead).status).toBe('redeemed');
	});

	describe('the batch manager', () => {
		const batched = trove({
			interestRate: '0',
			interestBatch: {
				id: 'b',
				batchManager: '0x3333333333333333333333333333333333333333',
				debt: '0',
				coll: '0',
				annualInterestRate: (35n * 10n ** 15n).toString(),
				annualManagementFee: '0'
			}
		});

		it('is the one the chain reads, over the subgraph’s', () => {
			expect(
				formatLive(batched, { ...nothingRead, batchManagers: { [KEY]: MANAGER } })
			).toMatchObject({ isInBatch: true, batchManager: MANAGER });
		});

		it('is none when the chain reads none, though the subgraph still lists one', () => {
			expect(formatLive(batched, { ...nothingRead, batchManagers: { [KEY]: null } })).toMatchObject(
				{
					isInBatch: false,
					batchManager: null
				}
			);
		});

		it('is the subgraph’s when the chain was not asked', () => {
			expect(formatLive(batched, nothingRead)).toMatchObject({
				isInBatch: true,
				batchManager: '0x3333333333333333333333333333333333333333'
			});
		});

		it('makes a loan the subgraph has outside a batch one in it when the chain says so', () => {
			expect(
				formatLive(trove(), { ...nothingRead, batchManagers: { [KEY]: MANAGER } })
			).toMatchObject({ isInBatch: true, batchManager: MANAGER });
		});
	});

	// The key is the branch and the trove, so another branch's trove with the
	// same id is not this one
	it('applies only what was read for this branch and this trove', () => {
		const elsewhere: LiveState = {
			liveData: { [liveKey(0, '0x6')]: liveData(), [liveKey(1, '0x7')]: liveData() },
			zombieFlags: { [liveKey(0, '0x6')]: true, [liveKey(1, '0x7')]: true },
			closedOnChain: { [liveKey(0, '0x6')]: 'closed', [liveKey(1, '0x7')]: 'closed' },
			batchManagers: { [liveKey(0, '0x6')]: MANAGER, [liveKey(1, '0x7')]: MANAGER },
			liveFailed: { [liveKey(0, '0x6')]: true, [liveKey(1, '0x7')]: true }
		};

		expect(formatLive(trove(), elsewhere)).toEqual(formatLive(trove(), nothingRead));
	});

	it('changes neither the trove nor the state it was given, and gives a new loan each time', () => {
		const record = trove();
		const state: LiveState = {
			liveData: { [KEY]: liveData() },
			zombieFlags: { [KEY]: true },
			closedOnChain: { [KEY]: 'closed' },
			batchManagers: { [KEY]: MANAGER },
			liveFailed: {}
		};
		const recordBefore = structuredClone(record);
		const stateBefore = structuredClone(state);

		const first = formatLive(record, state);
		const second = formatLive(record, state);

		expect(record).toEqual(recordBefore);
		expect(state).toEqual(stateBefore);
		expect(second).not.toBe(first);
		expect(second).toEqual(first);
	});
});

import { describe, it, expect } from 'vitest';
import type { Trove } from '#lib/internals/graphql/index.js';
import { indexedLoan } from '#lib/internals/troves/live.js';

const WAD = 10n ** 18n;

function trove(extra: Partial<Trove>): Trove {
	return {
		id: '2:0x6',
		troveId: '0x6',
		borrower: '0x1111111111111111111111111111111111111111',
		status: 'redeemed',
		collateral: { id: '2', collIndex: 2 },
		deposit: (7n * WAD).toString(),
		debt: (5000n * WAD).toString(),
		stake: '0',
		interestRate: '50000000000000000',
		interestBatch: null,
		createdAt: '1780000000',
		updatedAt: '1791000000',
		closedAt: null,
		mightBeLeveraged: false,
		...extra
	};
}

// Upstream's redeemed-loan notice: the subgraph counts redemptions from the
// owner's last action, and resets the count (and the status) on the next one
describe('indexedLoan: redemptions', () => {
	it('reads the redemptions since the last change to a redeemed loan', () => {
		const formatted = indexedLoan(
			trove({
				lastUserActionAt: '1791768335',
				redemptionCount: 42,
				redeemedDebt: '49890319614280280000000',
				redeemedColl: '19566785626367498000'
			}),
			['ETH', 'WSTETH', 'RETH']
		);

		expect(formatted.redemptions).toEqual({
			count: 42,
			since: new Date(1791768335 * 1000),
			debt: 49890319614280280000000n,
			coll: 19566785626367498000n
		});
	});

	// A liquidation isn't the owner's action, so the count it had stays
	it('has none for a liquidated loan, whose count the liquidation left behind', () => {
		const liquidated = trove({
			status: 'liquidated',
			lastUserActionAt: '1791768335',
			redemptionCount: 2,
			redeemedDebt: (900n * WAD).toString(),
			redeemedColl: (WAD / 3n).toString()
		});
		expect(indexedLoan(liquidated, ['ETH', 'WSTETH', 'RETH']).redemptions).toBeNull();
	});

	it('has none for a loan its owner changed since, or one listed from the chain', () => {
		const changed = trove({
			status: 'active',
			lastUserActionAt: '1791768335',
			redemptionCount: 0,
			redeemedDebt: '0',
			redeemedColl: '0'
		});
		expect(indexedLoan(changed, ['ETH', 'WSTETH', 'RETH']).redemptions).toBeNull();
		expect(indexedLoan(trove({}), ['ETH', 'WSTETH', 'RETH']).redemptions).toBeNull();
	});
});

describe('indexedLoan', () => {
	it('refuses a trove on a branch this deployment lacks, naming it', () => {
		const stranger = trove({ id: '4:0x6', collateral: { id: '4', collIndex: 4 } });

		expect(() => indexedLoan(stranger, ['ETH', 'WSTETH', 'RETH'])).toThrow('collateral index 4');
	});
});

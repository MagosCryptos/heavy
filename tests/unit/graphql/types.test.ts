import { describe, it, expect } from 'vitest';
import { formatTrove, troveBranch, TROVES_BY_ACCOUNT, type Trove } from '#lib/graphql/index.js';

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
describe('formatTrove: redemptions', () => {
	it('reads the redemptions since the last change to a redeemed loan', () => {
		const formatted = formatTrove(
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
		expect(formatTrove(liquidated, ['ETH', 'WSTETH', 'RETH']).redemptions).toBeNull();
	});

	it('has none for a loan its owner changed since, or one listed from the chain', () => {
		const changed = trove({
			status: 'active',
			lastUserActionAt: '1791768335',
			redemptionCount: 0,
			redeemedDebt: '0',
			redeemedColl: '0'
		});
		expect(formatTrove(changed, ['ETH', 'WSTETH', 'RETH']).redemptions).toBeNull();
		expect(formatTrove(trove({}), ['ETH', 'WSTETH', 'RETH']).redemptions).toBeNull();
	});

	it('asks the subgraph for them with the account’s troves', () => {
		for (const field of ['lastUserActionAt', 'redemptionCount', 'redeemedColl', 'redeemedDebt']) {
			expect(TROVES_BY_ACCOUNT).toContain(field);
		}
	});
});

describe('troveBranch', () => {
	it('is the branch the subgraph puts the trove on', () => {
		expect(troveBranch(trove({ collateral: { id: '0', collIndex: 0 } }))).toBe(0);
		expect(troveBranch(trove({ collateral: { id: '2', collIndex: 2 } }))).toBe(2);
	});

	it('refuses a trove on a branch this deployment lacks, naming it', () => {
		const stranger = trove({ id: '4:0x6', collateral: { id: '4', collIndex: 4 } });

		expect(() => troveBranch(stranger)).toThrow('Trove 4:0x6 is on collateral index 4');
		expect(() => formatTrove(stranger, ['ETH', 'WSTETH', 'RETH'])).toThrow('collateral index 4');
	});
});

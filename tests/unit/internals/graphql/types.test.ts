import { describe, it, expect } from 'vitest';
import { troveBranch, TROVES_BY_ACCOUNT, type Trove } from '#lib/internals/graphql/index.js';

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

describe('troveBranch', () => {
	it('is the branch the subgraph puts the trove on', () => {
		expect(troveBranch(trove({ collateral: { id: '0', collIndex: 0 } }))).toBe(0);
		expect(troveBranch(trove({ collateral: { id: '2', collIndex: 2 } }))).toBe(2);
	});

	it('refuses a trove on a branch this deployment lacks, naming it', () => {
		const stranger = trove({ id: '4:0x6', collateral: { id: '4', collIndex: 4 } });

		expect(() => troveBranch(stranger)).toThrow('Trove 4:0x6 is on collateral index 4');
	});
});

describe('TROVES_BY_ACCOUNT', () => {
	// The loan's redeemed-loan notice counts from the owner's last action
	it('asks for the redemptions since the owner last acted', () => {
		for (const field of ['lastUserActionAt', 'redemptionCount', 'redeemedColl', 'redeemedDebt']) {
			expect(TROVES_BY_ACCOUNT).toContain(field);
		}
	});
});

import { describe, it, expect } from 'vitest';
import { invalidationsFor } from '#lib/transactions/invalidations.js';
import type { DataTag } from '#lib/utils/invalidation.js';

// What each page read again by hand when its flow succeeded, before the flows
// named it: a flow that loses one of these tags leaves that figure on screen
// as it was before the transaction. The table may name more (the loan page
// that adjusts a trove did not read the branch figures again, and the pool
// totals it changes are on the dashboard), never fewer.
const READ_BY_HAND: Record<string, DataTag[]> = {
	// BorrowForm and MultiplyForm: the collateral balance
	openBorrow: ['balances'],
	openLeverage: ['balances'],
	// loan/colldebt: both balances and the loan's live figures
	adjustTrove: ['balances', 'loans'],
	// loan/rate: the loan's live figures
	adjustInterestRate: ['loans'],
	setBatchManager: ['loans'],
	switchBatchManager: ['loans'],
	removeFromBatch: ['loans'],
	// loan/leverage and loan/close
	updateLeverage: ['loans'],
	closeLeverage: ['loans'],
	closeTrove: ['loans'],
	// the loan layout and /account: the surplus
	claimCollateralSurplus: ['loans'],
	// earn/[pool]: the deposits and the BOLD balance
	earnDeposit: ['earn', 'balances'],
	earnWithdraw: ['earn', 'balances'],
	earnClaim: ['earn', 'balances'],
	earnClaimColl: ['earn', 'balances'],
	earnCompound: ['earn'],
	// earn/sbold: the BOLD balance and the vault
	sboldDeposit: ['balances', 'sbold'],
	sboldRedeem: ['balances', 'sbold'],
	// redeem and redeem/shutdown: the BOLD balance, and the redeemable troves
	redeemBold: ['balances'],
	urgentRedemption: ['balances', 'branches'],
	// the stake form: governance and the LQTY balance
	stakeLqty: ['stake', 'balances'],
	unstakeLqty: ['stake', 'balances'],
	// stake/claim, the bribes panel, the voting panel
	claimStakingRewards: ['stake'],
	claimBribes: ['stake'],
	allocateVotingPower: ['stake'],
	// /legacy
	legacyCloseTrove: ['legacy'],
	legacyEarnWithdraw: ['legacy'],
	legacyUnstake: ['legacy']
};

describe('what a flow changes', () => {
	it.each(Object.entries(READ_BY_HAND))('%s names what its page read again', (flowId, tags) => {
		expect(invalidationsFor(flowId)).toEqual(expect.arrayContaining(tags));
	});

	// A flow that moves BOLD or collateral changes the pools' and branches' figures
	it.each(['openBorrow', 'adjustTrove', 'closeTrove', 'earnDeposit', 'redeemBold'])(
		'%s changes the branch totals',
		(flowId) => {
			expect(invalidationsFor(flowId)).toContain('branches');
		}
	);

	it('names nothing for a flow it does not know', () => {
		expect(invalidationsFor('notAFlow')).toEqual([]);
	});
});

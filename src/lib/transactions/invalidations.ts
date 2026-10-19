// What each flow changes, as the kinds of data that have to be read again
// once it lands (utils/invalidation.ts). A page that starts a flow no longer
// lists the refreshes: a new flow cannot be added without saying here what it
// changes, since the table has to cover every flow id.

import type { DataTag } from '#lib/utils/invalidation.js';
import type { TxRequest } from './types.js';

type FlowId = TxRequest['flowId'];

const INVALIDATIONS = {
	openBorrow: ['balances', 'loans', 'branches'],
	adjustTrove: ['balances', 'loans', 'branches'],
	closeTrove: ['balances', 'loans', 'branches'],
	adjustInterestRate: ['loans', 'branches'],
	setBatchManager: ['loans', 'branches'],
	switchBatchManager: ['loans', 'branches'],
	removeFromBatch: ['loans', 'branches'],
	openLeverage: ['balances', 'loans', 'branches'],
	updateLeverage: ['balances', 'loans', 'branches'],
	closeLeverage: ['balances', 'loans', 'branches'],
	claimCollateralSurplus: ['balances', 'loans'],
	// A redemption can take from the account's own loans too
	redeemBold: ['balances', 'loans', 'branches'],
	urgentRedemption: ['balances', 'loans', 'branches'],
	earnDeposit: ['balances', 'earn', 'branches'],
	earnWithdraw: ['balances', 'earn', 'branches'],
	earnClaim: ['balances', 'earn', 'branches'],
	earnClaimColl: ['balances', 'earn'],
	earnCompound: ['earn', 'branches'],
	stakeLqty: ['balances', 'stake'],
	unstakeLqty: ['balances', 'stake'],
	claimStakingRewards: ['balances', 'stake'],
	allocateVotingPower: ['stake'],
	claimBribes: ['balances', 'stake'],
	// The vault deposits into the stability pools
	sboldDeposit: ['balances', 'sbold', 'branches'],
	sboldRedeem: ['balances', 'sbold', 'branches'],
	// V2-Legacy pays collateral and tokens back to the wallet
	legacyCloseTrove: ['legacy', 'balances'],
	legacyEarnWithdraw: ['legacy', 'balances'],
	legacyUnstake: ['legacy', 'balances']
} as const satisfies Record<FlowId, readonly DataTag[]>;

/** The kinds of data the flow changes; none for an id not in the table */
export function invalidationsFor(flowId: string): readonly DataTag[] {
	return (INVALIDATIONS as Record<string, readonly DataTag[]>)[flowId] ?? [];
}

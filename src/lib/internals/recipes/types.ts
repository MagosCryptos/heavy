// The requests a form hands in, and what a recipe is for one kind of them

import type { Address, BranchId, DataTag, InitiativeAllocation } from '#lib/types/index.js';
import type { Web3FlowStepOptions } from '#lib/web3state/index.js';
import type { Path } from '$app/types';
import type { LegacyBranchId } from '../../../config/legacy.js';

/** One line of the summary a flow shows before step 1 */
export interface TxReviewItem {
	label: string;
	value: string;
}

// Request types for different operations
interface BaseTxRequest {
	recipeId: string;
	account: Address;
}

// Open borrow position (new trove)
export interface OpenBorrowRequest extends BaseTxRequest {
	recipeId: 'openBorrow';
	branchId: BranchId;
	collateralAmount: bigint;
	borrowAmount: bigint;
	interestRate: bigint;
	maxUpfrontFee: bigint;
	// Interest-rate delegate (batch manager). When set, the trove joins the
	// batch and annualInterestRate is forced to 0 on-chain.
	batchManager?: Address;
}

// Adjust existing trove
export interface AdjustTroveRequest extends BaseTxRequest {
	recipeId: 'adjustTrove';
	branchId: BranchId;
	troveId: string;
	collateralChange: bigint; // positive = deposit, negative = withdraw
	debtChange: bigint; // positive = borrow more, negative = repay
	maxUpfrontFee: bigint;
}

// Close trove
export interface CloseTroveRequest extends BaseTxRequest {
	recipeId: 'closeTrove';
	branchId: BranchId;
	troveId: string;
}

// Deposit to stability pool
export interface EarnDepositRequest extends BaseTxRequest {
	recipeId: 'earnDeposit';
	branchId: BranchId;
	amount: bigint;
}

// Withdraw from stability pool
export interface EarnWithdrawRequest extends BaseTxRequest {
	recipeId: 'earnWithdraw';
	branchId: BranchId;
	amount: bigint;
	claimRewards: boolean;
}

// Claim stability pool rewards
export interface EarnClaimRequest extends BaseTxRequest {
	recipeId: 'earnClaim';
	branchId: BranchId;
}

// Compound stability pool BOLD rewards (re-deposit yield without claiming collateral)
export interface EarnCompoundRequest extends BaseTxRequest {
	recipeId: 'earnCompound';
	branchId: BranchId;
}

// Recover collateral previously stashed by a withdraw with doClaim=false, once
// the deposit is 0 (withdrawFromSP(0,true) would revert without a deposit).
export interface EarnClaimCollRequest extends BaseTxRequest {
	recipeId: 'earnClaimColl';
	branchId: BranchId;
}

// Stake LQTY
export interface StakeLqtyRequest extends BaseTxRequest {
	recipeId: 'stakeLqty';
	amount: bigint;
}

// Unstake LQTY
export interface UnstakeLqtyRequest extends BaseTxRequest {
	recipeId: 'unstakeLqty';
	amount: bigint;
}

// Claim staking rewards
export interface ClaimStakingRewardsRequest extends BaseTxRequest {
	recipeId: 'claimStakingRewards';
}

// Redeem BOLD for collateral
export interface RedeemBoldRequest extends BaseTxRequest {
	recipeId: 'redeemBold';
	amount: bigint;
	maxIterationsPerCollateral: number;
	// Predicted redemption rate (18 decimals) from the simulation shown to the user
	feePct: bigint;
	// Predicted collateral received per branch, indexed by branch id (18 decimals)
	collRedeemed: bigint[];
	// Accepted slippage on the fee and received collateral (18 decimals)
	slippageTolerance: bigint;
}

// Urgent (shutdown-branch) redemption
export interface UrgentRedemptionRequest extends BaseTxRequest {
	recipeId: 'urgentRedemption';
	branchId: BranchId;
	boldAmount: bigint;
	// Troves to redeem against, in redemption order
	troveIds: bigint[];
	// Minimum total collateral accepted (18 decimals) — the slippage floor
	minCollateral: bigint;
}

// Adjust interest rate
export interface AdjustInterestRateRequest extends BaseTxRequest {
	recipeId: 'adjustInterestRate';
	branchId: BranchId;
	troveId: string;
	newInterestRate: bigint;
	/** The form said it is charged no upfront fee: one that would be is not sent */
	noFee: boolean;
	// No maxUpfrontFee: the recipe predicts the fee at execution time and caps
	// the transaction just above it, the same way the batch recipes do.
}

// Open leveraged position (multiply)
export interface OpenLeverageRequest extends BaseTxRequest {
	recipeId: 'openLeverage';
	branchId: BranchId;
	collateralAmount: bigint; // Initial deposit
	flashLoanAmount: bigint; // Amount to borrow via flash loan
	boldAmount: bigint; // BOLD to swap for collateral
	interestRate: bigint;
	batchManager?: Address; // Optional batch manager for rate delegation
	maxUpfrontFee: bigint;
}

// Update leveraged position (lever up/down). Each direction carries exactly
// the amounts its zapper call takes, so neither can be built without them.
interface UpdateLeverageBase extends BaseTxRequest {
	recipeId: 'updateLeverage';
	branchId: BranchId;
	troveId: string;
	flashLoanAmount: bigint;
}

export interface LeverUpRequest extends UpdateLeverageBase {
	direction: 'up';
	/** BOLD to borrow, to buy the flash-loaned collateral */
	boldAmount: bigint;
	/** The most the added debt's upfront fee may be */
	maxUpfrontFee: bigint;
}

export interface LeverDownRequest extends UpdateLeverageBase {
	direction: 'down';
	/** The least BOLD the flash-loaned collateral must sell for */
	minBoldAmount: bigint;
}

export type UpdateLeverageRequest = LeverUpRequest | LeverDownRequest;

// Close leveraged position to collateral
export interface CloseLeverageRequest extends BaseTxRequest {
	recipeId: 'closeLeverage';
	branchId: BranchId;
	troveId: string;
	flashLoanAmount: bigint; // Amount to flash loan for repayment
	boldAmount: bigint; // The BOLD selling it was quoted at: the debt, slippage included
	minCollateralAmount: bigint; // Min collateral to receive after close
}

// Join a batch manager for interest rate delegation
export interface SetBatchManagerRequest extends BaseTxRequest {
	recipeId: 'setBatchManager';
	branchId: BranchId;
	troveId: string;
	batchManager: Address; // The batch manager to delegate to
}

// Switch to a different batch manager (trove already delegated)
export interface SwitchBatchManagerRequest extends BaseTxRequest {
	recipeId: 'switchBatchManager';
	branchId: BranchId;
	troveId: string;
	newBatchManager: Address;
	// The trove's current (old batch) rate — locates its list position for removal
	currentInterestRate: bigint;
	// The new batch's current rate — locates the insert position
	newInterestRate: bigint;
}

// Leave a batch manager (return to manual interest rate management)
export interface RemoveFromBatchRequest extends BaseTxRequest {
	recipeId: 'removeFromBatch';
	branchId: BranchId;
	troveId: string;
	newInterestRate: bigint; // Rate to set after leaving batch
	/** The form said it is charged no upfront fee: one that would be is not sent */
	noFee: boolean;
}

// Governance voting - allocate voting power to initiatives
export interface AllocateVotingPowerRequest extends BaseTxRequest {
	recipeId: 'allocateVotingPower';
	// Initiatives to reset (remove all votes/vetoes from)
	initiativesToReset: Address[];
	// What to vote or veto on, after the reset
	allocations: InitiativeAllocation[];
}

// Claim bribes from governance initiatives
export interface ClaimBribesRequest extends BaseTxRequest {
	recipeId: 'claimBribes';
	// Initiatives to claim from (each with epoch and proof)
	claims: Array<{
		initiative: Address;
		epoch: bigint;
		prevLQTYAllocationEpoch: bigint;
		prevTotalLQTYAllocationEpoch: bigint;
	}>;
}

// Claim collateral surplus from liquidated trove
export interface ClaimCollateralSurplusRequest extends BaseTxRequest {
	recipeId: 'claimCollateralSurplus';
	branchId: BranchId;
}

// Deposit BOLD to sBOLD vault
export interface SboldDepositRequest extends BaseTxRequest {
	recipeId: 'sboldDeposit';
	boldAmount: bigint; // BOLD to deposit
	// The sBOLD the form previewed for boldAmount. The vault takes no minimum,
	// so the recipe refuses to deposit if it would now mint under 0.5% less.
	expectedSbold: bigint;
}

// Redeem sBOLD for BOLD
export interface SboldRedeemRequest extends BaseTxRequest {
	recipeId: 'sboldRedeem';
	sboldAmount: bigint; // sBOLD shares to redeem
	// The BOLD the form previewed for sboldAmount; refused if it would now pay under 0.5% less
	expectedBold: bigint;
}

// Union of all request types
export type TxRequest =
	| OpenBorrowRequest
	| AdjustTroveRequest
	| CloseTroveRequest
	| EarnDepositRequest
	| EarnWithdrawRequest
	| EarnClaimRequest
	| EarnCompoundRequest
	| EarnClaimCollRequest
	| StakeLqtyRequest
	| UnstakeLqtyRequest
	| ClaimStakingRewardsRequest
	| RedeemBoldRequest
	| UrgentRedemptionRequest
	| AdjustInterestRateRequest
	| OpenLeverageRequest
	| UpdateLeverageRequest
	| CloseLeverageRequest
	| SetBatchManagerRequest
	| SwitchBatchManagerRequest
	| RemoveFromBatchRequest
	| AllocateVotingPowerRequest
	| ClaimBribesRequest
	| ClaimCollateralSurplusRequest
	| SboldDepositRequest
	| SboldRedeemRequest
	| LegacyCloseTroveRequest
	| LegacyEarnWithdrawRequest
	| LegacyUnstakeRequest;

/**
 * The requests that act on a trove of the signing account: any request that
 * names a trove, but the legacy one, whose trove is on the first deployment's
 * contracts. A recipe for one of these says `ownTrove: true` to defineRecipe,
 * which checks the trove is the account's before any step is built; a new
 * request that names a trove has to say it too.
 */
export type OwnTroveRequest = Exclude<
	Extract<TxRequest, { troveId: string }>,
	LegacyCloseTroveRequest
>;

// V2-Legacy (src/config/legacy.ts): close a loan, withdraw the Stability
// Pool deposits, unstake the LQTY
export interface LegacyCloseTroveRequest extends BaseTxRequest {
	recipeId: 'legacyCloseTrove';
	branchId: LegacyBranchId;
	troveId: string;
}

export interface LegacyEarnWithdrawRequest extends BaseTxRequest {
	recipeId: 'legacyEarnWithdraw';
	branchIds: LegacyBranchId[];
}

export interface LegacyUnstakeRequest extends BaseTxRequest {
	recipeId: 'legacyUnstake';
}

// Where the back and success buttons of a recipe's flow go. The path is typed as an app path,
// so a link to a route that doesn't exist fails the type check rather than the
// navigation (goto rejects unknown routes).
export interface RecipeLink {
	path: Path;
	// Query string appended to the resolved path, like '?coll=0&trove=1'
	search?: `?${string}`;
	label: string;
}

// What a flow is made from, for one kind of request (see defineRecipe)
export interface Recipe<T extends TxRequest = TxRequest> {
	// One whose wording depends on the request (lever up or down) gives a function
	title: string | ((request: T) => string);
	// Build steps based on request
	getSteps: (request: T) => Promise<Web3FlowStepOptions[]>;
	// Success message
	getSuccessMessage: (request: T) => string;
	// Links
	getBackLink?: (request: T) => RecipeLink;
	getSuccessLink?: (request: T) => RecipeLink;
	// The kinds of data its flow changes, read again as each of its steps is
	// mined, unless the step names its own (see web3state/invalidation.ts); a
	// defined recipe has to say, even if with none
	invalidates?: readonly DataTag[];
}

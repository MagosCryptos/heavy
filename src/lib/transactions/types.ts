// Transaction flow types for Web3 operations

import type { Address, BranchId, DataTag, InitiativeAllocation } from '#lib/types/index.js';
import type { Path } from '$app/types';
import type { LegacyBranchId } from '../../config/legacy.js';

// Individual step in a transaction flow
export interface TxStep {
	id: string;
	label: string;
	// 'pending' while the wallet is asked, 'confirming' until the transaction is mined
	status: 'idle' | 'pending' | 'confirming' | 'success' | 'error';
	// Mined/real transaction hash (used for the explorer link + receipt wait).
	txHash?: `0x${string}`;
	// Unresolved Safe proposal hash (a Safe returns this instead of a mined hash;
	// resolved to txHash once the multisig transaction executes on-chain).
	safeTxHash?: `0x${string}`;
	error?: {
		name: string;
		message: string;
	};
	/** Failed while waiting for its receipt: the transaction may still be waiting to be mined */
	unmined?: boolean;
}

/** One line of the summary a flow shows before step 1 */
export interface TxReviewItem {
	label: string;
	value: string;
}

// Transaction flow state
export interface TxFlowState {
	title: string;
	steps: TxStep[];
	currentStepIndex: number;
	// Overall flow status
	// 'held': the account has transactions waiting to be mined, which a new one
	// would queue behind; nothing is sent unless the user chooses to anyway
	// 'review': showing its summary, waiting for the user to confirm step 1
	status: 'idle' | 'held' | 'review' | 'pending' | 'success' | 'error';
	// How many of the account's transactions were waiting to be mined, while held
	waiting?: number;
	// Whether the signer is a Safe, read from the chain when the flow started.
	// A Safe submission returns a proposal hash, which must not be waited on as
	// if it were a mined one.
	viaSafe: boolean;
	// The Safe's address when viaSafe: only its ExecutionSuccess event for a
	// step's safeTxHash confirms that step
	safe?: `0x${string}`;
	// What the user confirms before step 1, when the flow asked for a review
	review?: TxReviewItem[];
	// The failed step is quote-bound and its simulation reverted, or the
	// transactions it was held behind have landed: Retry would send steps built
	// from what no longer holds, so the flow must be started again
	needsRestart?: boolean;
	error?: string;
	successMessage?: string;
	backLink?: TxFlowLink;
	successLink?: TxFlowLink;
}

// Flow request types for different operations
interface BaseTxRequest {
	flowId: string;
	account: Address;
}

// Open borrow position (new trove)
export interface OpenBorrowRequest extends BaseTxRequest {
	flowId: 'openBorrow';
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
	flowId: 'adjustTrove';
	branchId: BranchId;
	troveId: string;
	collateralChange: bigint; // positive = deposit, negative = withdraw
	debtChange: bigint; // positive = borrow more, negative = repay
	maxUpfrontFee: bigint;
}

// Close trove
export interface CloseTroveRequest extends BaseTxRequest {
	flowId: 'closeTrove';
	branchId: BranchId;
	troveId: string;
}

// Deposit to stability pool
export interface EarnDepositRequest extends BaseTxRequest {
	flowId: 'earnDeposit';
	branchId: BranchId;
	amount: bigint;
}

// Withdraw from stability pool
export interface EarnWithdrawRequest extends BaseTxRequest {
	flowId: 'earnWithdraw';
	branchId: BranchId;
	amount: bigint;
	claimRewards: boolean;
}

// Claim stability pool rewards
export interface EarnClaimRequest extends BaseTxRequest {
	flowId: 'earnClaim';
	branchId: BranchId;
}

// Compound stability pool BOLD rewards (re-deposit yield without claiming collateral)
export interface EarnCompoundRequest extends BaseTxRequest {
	flowId: 'earnCompound';
	branchId: BranchId;
}

// Recover collateral previously stashed by a withdraw with doClaim=false, once
// the deposit is 0 (withdrawFromSP(0,true) would revert without a deposit).
export interface EarnClaimCollRequest extends BaseTxRequest {
	flowId: 'earnClaimColl';
	branchId: BranchId;
}

// Stake LQTY
export interface StakeLqtyRequest extends BaseTxRequest {
	flowId: 'stakeLqty';
	amount: bigint;
}

// Unstake LQTY
export interface UnstakeLqtyRequest extends BaseTxRequest {
	flowId: 'unstakeLqty';
	amount: bigint;
}

// Claim staking rewards
export interface ClaimStakingRewardsRequest extends BaseTxRequest {
	flowId: 'claimStakingRewards';
}

// Redeem BOLD for collateral
export interface RedeemBoldRequest extends BaseTxRequest {
	flowId: 'redeemBold';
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
	flowId: 'urgentRedemption';
	branchId: BranchId;
	boldAmount: bigint;
	// Troves to redeem against, in redemption order
	troveIds: bigint[];
	// Minimum total collateral accepted (18 decimals) — the slippage floor
	minCollateral: bigint;
}

// Adjust interest rate
export interface AdjustInterestRateRequest extends BaseTxRequest {
	flowId: 'adjustInterestRate';
	branchId: BranchId;
	troveId: string;
	newInterestRate: bigint;
	// No maxUpfrontFee: the flow predicts the fee at execution time and caps
	// the transaction just above it, the same way the batch flows do.
}

// Open leveraged position (multiply)
export interface OpenLeverageRequest extends BaseTxRequest {
	flowId: 'openLeverage';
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
	flowId: 'updateLeverage';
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
	flowId: 'closeLeverage';
	branchId: BranchId;
	troveId: string;
	flashLoanAmount: bigint; // Amount to flash loan for repayment
	minCollateralAmount: bigint; // Min collateral to receive after close
}

// Join a batch manager for interest rate delegation
export interface SetBatchManagerRequest extends BaseTxRequest {
	flowId: 'setBatchManager';
	branchId: BranchId;
	troveId: string;
	batchManager: Address; // The batch manager to delegate to
}

// Switch to a different batch manager (trove already delegated)
export interface SwitchBatchManagerRequest extends BaseTxRequest {
	flowId: 'switchBatchManager';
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
	flowId: 'removeFromBatch';
	branchId: BranchId;
	troveId: string;
	newInterestRate: bigint; // Rate to set after leaving batch
}

// Governance voting - allocate voting power to initiatives
export interface AllocateVotingPowerRequest extends BaseTxRequest {
	flowId: 'allocateVotingPower';
	// Initiatives to reset (remove all votes/vetoes from)
	initiativesToReset: Address[];
	// What to vote or veto on, after the reset
	allocations: InitiativeAllocation[];
}

// Claim bribes from governance initiatives
export interface ClaimBribesRequest extends BaseTxRequest {
	flowId: 'claimBribes';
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
	flowId: 'claimCollateralSurplus';
	branchId: BranchId;
}

// Deposit BOLD to sBOLD vault
export interface SboldDepositRequest extends BaseTxRequest {
	flowId: 'sboldDeposit';
	boldAmount: bigint; // BOLD to deposit
	// The sBOLD the form previewed for boldAmount. The vault takes no minimum,
	// so the flow refuses to deposit if it would now mint under 0.5% less.
	expectedSbold: bigint;
}

// Redeem sBOLD for BOLD
export interface SboldRedeemRequest extends BaseTxRequest {
	flowId: 'sboldRedeem';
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
 * contracts. A flow for one of these says `ownTrove: true` to defineFlow,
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
	flowId: 'legacyCloseTrove';
	branchId: LegacyBranchId;
	troveId: string;
}

export interface LegacyEarnWithdrawRequest extends BaseTxRequest {
	flowId: 'legacyEarnWithdraw';
	branchIds: LegacyBranchId[];
}

export interface LegacyUnstakeRequest extends BaseTxRequest {
	flowId: 'legacyUnstake';
}

// Step definition for building flows
export interface TxStepDefinition {
	id: string;
	label: string;
	// Execute the step, returns tx hash on success
	execute: () => Promise<`0x${string}`>;
	// The step sends terms fixed when the flow was built, from a DEX quote or a
	// redemption preview (a minimum out, a flash-loan size). Once its simulation
	// reverts, sending the same terms again can't succeed, so the flow offers
	// "Start again" for a fresh quote in place of Retry.
	quoteBound?: boolean;
	// The kinds of data this step changes, where that is not what its flow
	// names (`invalidates` below): an approval changes nothing a value names,
	// and says so with an empty list. Read again once the step is mined.
	invalidates?: readonly DataTag[];
}

// Where a flow's back and success buttons go. The path is typed as an app path,
// so a link to a route that doesn't exist fails the type check rather than the
// navigation (goto rejects unknown routes).
export interface TxFlowLink {
	path: Path;
	// Query string appended to the resolved path, like '?coll=0&trove=1'
	search?: `?${string}`;
	label: string;
}

// Flow definition: what a flow is for one kind of request (see defineFlow)
export interface TxFlowDefinition<T extends TxRequest = TxRequest> {
	// A flow whose wording depends on the request (lever up or down) gives a function
	title: string | ((request: T) => string);
	// Build steps based on request
	getSteps: (request: T) => Promise<TxStepDefinition[]>;
	// Success message
	getSuccessMessage: (request: T) => string;
	// Links
	getBackLink?: (request: T) => TxFlowLink;
	getSuccessLink?: (request: T) => TxFlowLink;
	// The kinds of data the flow changes, read again as each of its steps is
	// mined, unless the step names its own (see web3state/invalidation.ts); a
	// defined flow has to say, even if with none
	invalidates?: readonly DataTag[];
}

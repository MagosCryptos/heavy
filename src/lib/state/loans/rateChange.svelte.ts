// The Interest Rate tab's form: a rate typed in or a delegate picked, what the
// loan looks like at that rate, the upfront fee it would charge, what holds it
// back, and the request the choice makes. The page kept all of it among its
// markup. Create it while the page initialises, as the effect inside needs:
// its $deriveds are then the page's, and a value read through one is shown.

import { isAddressEqual } from 'viem';
import { protocolStats, wallet } from '#lib/state/index.js';
import { readBlockTime } from '#lib/internals/web3/index.js';
import type { Address, Delegate } from '#lib/types/index.js';
import type {
	AdjustInterestRateRequest,
	RemoveFromBatchRequest,
	SetBatchManagerRequest,
	SwitchBatchManagerRequest,
	TxReviewItem
} from '#lib/state/transactions/index.js';
import {
	INVALID_NUMBER_MESSAGE,
	formatRatePercent,
	isInvalidNumber,
	parseRatePercent,
	toFloat
} from '#lib/utils/decimal.js';
import { formatNumber } from '#lib/utils/format.js';
import { Web3Value } from '#lib/web3state/index.js';
import { LoanTab } from './loanTab.svelte.js';
import { rateCooldown, type LoanScope } from './loanView.js';
import { readDelegateFigures } from './delegateFigures.js';
import { PickedDelegate } from './pickedDelegate.svelte.js';
import { ccrRestrictionFor } from './positionAssessment.js';
import { isBelowBatchFloor, isValidInterestRate } from './positionChecks.js';
import { redemptionRisk } from './redemptionRisk.js';
import { valueOfPredictedUpfrontFee } from './upfrontFee.svelte.js';

// Leaving a batch at the batch's own rate is free at any time:
// _removeFromBatch charges the upfront fee only when the new rate differs
// from the batch's *and* the cooldown is running. So for a batched trove an
// unchanged rate is a submission in its own right — it means "leave the
// delegate" — and requiring a change pushed users into paying the fee.
//
// "Unchanged" means within half a hundredth of a percentage point of the
// on-chain rate, the most the two-decimal seed can differ from it. A
// 0.01-point change is a change.
const KEEP_RATE_TOLERANCE = 5n * 10n ** 13n;

// The rate removeFromBatch is sent. Keeping the batch's rate has to send it
// exactly: currentRate is a lossy Number round-trip of the on-chain value, so
// re-parsing the displayed percentage misses the contract's equality test by
// a few wei and the fee comes back. getLatestTroveData reports a batched
// trove's rate as the batch's, so the trove's own bigint is that value.
// `current` is the trove's own rate (`trove.interestRate`).
function removeFromBatchRate(current: bigint, keep: boolean, rate: bigint): bigint {
	return keep ? current : rate;
}

export class RateChangeForm extends LoanTab {
	/** The rate typed, in percent; seeded with the loan's own until the user edits it */
	interestRate = $state('5.5');
	/** Setting the rate by hand, or handing it to a delegate */
	rateMode = $state<'manual' | 'delegate'>('manual');
	readonly #picked = new PickedDelegate(() => this.branchId);

	#userEdited = $state(false);
	// A zombie loan can't change its rate: BorrowerOperations.adjustTroveInterestRate
	// requires an *active* trove, so it reverts until the debt is topped back up.

	/** The delegate the loan is with now, or null */
	readonly loanDelegate = $derived(this.loan.batchManager as Address | null);
	readonly isInBatch = $derived(Boolean(this.loanDelegate));

	// The rate the manual paths submit: whatever the text field holds, parsed
	// exactly (null when it isn't a number). #manualRate is its percent, for
	// display and the bounds check.
	readonly #manualRateFraction = $derived(parseRatePercent(this.interestRate));
	readonly #manualRate = $derived(
		this.#manualRateFraction === null ? 0 : toFloat(this.#manualRateFraction, 16)
	);

	/** The text field's complaint, or '' */
	readonly inputError = $derived(
		this.rateMode === 'manual' && isInvalidNumber(this.interestRate, 16)
			? INVALID_NUMBER_MESSAGE
			: ''
	);

	/** The delegate picked is the one the loan is with, as once a switch to it has landed */
	readonly isWithPicked = $derived.by(() => {
		const picked = this.selectedDelegate;
		return (
			picked !== null &&
			this.loanDelegate !== null &&
			isAddressEqual(picked.address, this.loanDelegate)
		);
	});
	// The delegate the loan would go to, in delegate mode: what the change
	// quotes, is charged for and sends. None for the one it is with, which
	// switchBatchManager refuses (BatchManagerNotNew)
	readonly #joining = $derived(
		this.rateMode === 'delegate' && !this.isWithPicked ? this.selectedDelegate : null
	);

	// The rate the trove ends up at. In delegate mode that is the delegate's,
	// not the text field — which holds the seeded current rate, or what was
	// typed before or after the pick. Summarising from the field showed
	// a 9% delegate's join fee under a "New Rate" of 5.5%. null until a delegate
	// is picked, so the summary shows nothing rather than a rate nobody chose.
	readonly #effectiveRate = $derived(
		this.rateMode === 'delegate'
			? this.selectedDelegate
				? Number(this.selectedDelegate.interestRate) / 1e16
				: null
			: this.#manualRate
	);
	// The rates before and after as exact 1e18 fractions, for the preview
	readonly currentRateFraction = $derived(this.trove?.interestRate ?? null);
	readonly newRateFraction = $derived(
		this.rateMode === 'delegate'
			? (this.selectedDelegate?.interestRate ?? null)
			: this.#manualRateFraction
	);
	readonly #debtWei = $derived(this.trove?.debt ?? null);
	/** The debt as the chain has it, until the trove loads the subgraph's figure */
	readonly outstandingDebt = $derived(this.#debtWei ?? this.loan.debtAmount);
	/** The debt for the field's Max, undefined with no trove */
	readonly debtForField = $derived(this.#debtWei ?? undefined);

	/** A year of interest on the debt at a rate (a 1e18 fraction), or null while either is unknown */
	yearlyInterestAt(rate: bigint | null): bigint | null {
		return rate === null || this.#debtWei === null ? null : (this.#debtWei * rate) / 10n ** 18n;
	}

	// Debt redeemed before this loan, and what that means for redemption risk,
	// at a rate. The brackets hold the loan's own debt at its current rate, so
	// at a higher bracket that debt would count as ahead of itself: it moves
	// with the loan, so it is taken out.
	#redemptionExposure(rate: bigint | null) {
		if (rate === null) return null;
		const branchId = this.loan.branchId;
		const inputs = protocolStats.getDebtInFront(branchId, rate);
		if (inputs === null || inputs.branchTotalDebt === 0n) return null;
		let debtInFront = inputs.debtInFront;
		const current =
			this.currentRateFraction === null
				? null
				: protocolStats.getDebtInFront(branchId, this.currentRateFraction);
		const debtWei = this.#debtWei;
		if (current && debtWei !== null && debtInFront > current.debtInFront) {
			debtInFront = debtInFront > debtWei ? debtInFront - debtWei : 0n;
		}
		const risk = redemptionRisk({ debtInFront, branchTotalDebt: inputs.branchTotalDebt });
		return risk === null ? null : { debtInFront, risk };
	}
	readonly currentExposure = $derived(this.#redemptionExposure(this.currentRateFraction));
	readonly newExposure = $derived(this.#redemptionExposure(this.newRateFraction));

	// The management fee of the delegate the loan is with now, for the fee
	// row: joining, switching or leaving changes it
	readonly #currentDelegate = new Web3Value({
		label: 'fetch the current delegate',
		read: readDelegateFigures,
		of: () => {
			const manager = this.loanDelegate;
			const bid = this.branchId;
			return manager ? [bid, manager] : null;
		}
	});
	readonly currentFee = $derived(this.isInBatch ? (this.#currentDelegate.current?.fee ?? null) : 0);
	readonly newFee = $derived(
		this.rateMode === 'delegate' ? (this.selectedDelegate?.fee ?? null) : 0
	);
	readonly showsFee = $derived(this.isInBatch || this.rateMode === 'delegate');

	readonly keepingRate = $derived.by(() => {
		const current = this.trove?.interestRate;
		const typed = this.#manualRateFraction;
		if (typed === null || current === undefined) return false;
		const difference = typed - current;
		return (difference < 0n ? -difference : difference) <= KEEP_RATE_TOLERANCE;
	});

	/**
	 * The loan leaves its delegate at the rate it has now, which charges
	 * nothing whenever it lands: it turns on no time
	 */
	readonly leavesAtCurrentRate = $derived(
		this.rateMode === 'manual' && this.isInBatch && this.keepingRate
	);

	readonly #isValidManualChange = $derived(
		wallet.isConnected &&
			this.#manualRateFraction !== null &&
			isValidInterestRate(this.#manualRateFraction) &&
			(!this.keepingRate || this.isInBatch)
	);

	// Upfront fee
	//
	// Every rate change made within INTEREST_RATE_ADJ_COOLDOWN (7 days) of the
	// previous one is charged an upfront fee of roughly a week's interest on
	// the *entire* debt — on a large loan that is hundreds of BOLD, and the
	// protocol gives no warning. Predict it here so the user sees the number
	// before signing; the request carries it, and its recipe holds the
	// transaction to it.
	//
	// Whether the cooldown is over is the chain's to say, by its own time. By
	// this device's clock, one that ran ahead had the page call a change free
	// that was then charged, with no fee shown to confirm.
	readonly #blockTime = new Web3Value({
		label: "read the chain's time",
		read: readBlockTime,
		of: () => []
	});
	readonly cooldown = $derived(
		rateCooldown(this.trove?.lastInterestRateAdjTime ?? null, this.#blockTime.current)
	);

	// null whenever a prediction isn't available, so it never blocks submission
	readonly upfrontFee = valueOfPredictedUpfrontFee(() => {
		const current = this.currentRateFraction;
		// Delegate mode without a pick, or no change worth submitting, has no
		// fee to quote yet.
		const joining = this.#joining;
		const quoting = this.rateMode === 'delegate' ? joining !== null : this.#isValidManualChange;
		if (current === null || this.isZombie || !quoting) return null;
		const bid = this.branchId;
		const tid = this.troveId;
		// Each of the four submit paths has its own predictor — using the
		// plain one everywhere would misreport the batch cases, which also
		// carry the manager's accrued management fee.
		if (joining) {
			return {
				operation: 'joinBatch',
				branchId: bid,
				troveId: tid,
				batchManager: joining.address
			};
		}
		const rate = this.#manualRateFraction;
		if (rate === null) return null;
		if (this.isInBatch) {
			return {
				operation: 'removeFromBatch',
				branchId: bid,
				troveId: tid,
				rate: removeFromBatchRate(current, this.keepingRate, rate)
			};
		}
		return { operation: 'adjustRate', branchId: bid, troveId: tid, rate };
	});

	// Joining or switching a batch charges the upfront fee and then needs
	// MCR + BCR on the debt with it (BorrowerOperations._applyUpfrontFee), so a
	// loan that is fine on its own can be refused. Without a price it isn't
	// judged here; the transaction's simulation still catches it.
	readonly belowBatchFloor = $derived(
		isBelowBatchFloor(
			this.#joining !== null,
			this.collateralPrice === null ? null : this.loan.collateralAmount * this.collateralPrice,
			this.loan.debtAmount +
				(this.upfrontFee.current === null ? 0 : toFloat(this.upfrontFee.current)),
			this.loan.branchId
		)
	);

	// The changes that charge the upfront fee, and with it BorrowerOperations'
	// check that the branch ends at CCR or above (_applyUpfrontFee :1186):
	// joining or switching a delegate, always; a manual change inside the
	// cooldown, unless it leaves a batch at the batch's own rate. In Safety
	// Mode every one of them reverts; otherwise, one whose fee would push the
	// branch under CCR. An unknown cooldown doesn't block.
	readonly #chargesFee = $derived(
		this.rateMode === 'delegate'
			? this.#joining !== null
			: this.#isValidManualChange && this.cooldown.running && !this.leavesAtCurrentRate
	);
	// The fee the change is said to add: none where it is free, and null while it
	// isn't known, as while the row above still shows the one of the rate typed
	// before (a value kept from other inputs was read at no time)
	readonly #shownFee = $derived.by(() => {
		if (!this.#chargesFee) return 0n;
		return this.upfrontFee.updatedAt === null ? null : this.upfrontFee.current;
	});
	readonly ccrBlock = $derived(
		this.hasTrove && !this.isZombie && this.#chargesFee
			? ccrRestrictionFor('fee', this.loan.branchId, {
					upfrontFee: this.upfrontFee.current ?? 0n
				})
			: null
	);
	// What is still possible without the fee
	readonly ccrHint = $derived(
		this.rateMode === 'delegate'
			? 'Joining or switching a delegate always charges one.'
			: this.isInBatch
				? `Leaving your delegate at its current rate is free, and so is any rate in ${this.cooldown.remaining}.`
				: `The rate can be changed without a fee in ${this.cooldown.remaining}.`
	);

	// What a change that charges the upfront fee shows before the wallet: the
	// fee is hundreds of BOLD on a large loan, and the protocol says nothing of
	// it on-chain. A free change asks for no extra confirmation.
	readonly feeReview = $derived.by((): TxReviewItem[] | undefined => {
		const effectiveRate = this.#effectiveRate;
		if (!this.#chargesFee || effectiveRate === null) return undefined;
		const fee = this.#shownFee;
		return [
			...(this.#joining ? [{ label: 'Delegate', value: this.#joining.name }] : []),
			{
				label: 'Interest rate',
				value: `${formatNumber(this.loan.interestRate, 2)}% → ${formatNumber(effectiveRate, 2)}%`
			},
			{
				label: 'Upfront fee',
				value:
					fee === null
						? 'About a week of interest on your whole debt'
						: `${formatNumber(toFloat(fee), 2)} BOLD, added to your debt`
			}
		];
	});

	readonly #isValidDelegateChange = $derived(
		wallet.isConnected && this.#joining !== null && !this.belowBatchFloor
	);
	/** Whether the choice may be sent */
	readonly isValid = $derived(
		this.hasTrove &&
			// The fee preview and the checks run on the loan's debt
			this.liveFigures &&
			!this.isZombie &&
			(this.rateMode === 'manual'
				? // Whether another rate is charged the fee is known by the chain's time
					this.#isValidManualChange && (this.leavesAtCurrentRate || this.cooldown.known)
				: this.#isValidDelegateChange) &&
			this.ccrBlock === null
	);

	constructor(scope: () => LoanScope) {
		super(scope);

		// Seed the field with the trove's current rate (once it loads) until the
		// user edits it, so the preview's rate change starts at 0 instead of a
		// misleading default like 5.5%. Rounded to hundredths of a percent;
		// keepingRate treats anything that close to the current rate as
		// unchanged.
		$effect(() => {
			const rate = this.trove?.interestRate;
			if (!this.#userEdited && rate !== undefined && rate > 0n) {
				this.interestRate = formatRatePercent(rate, 2);
			}
		});
	}

	/** The delegate picked, with its figures as last read; it stays picked while the rate is typed */
	get selectedDelegate(): Delegate | null {
		return this.#picked.current;
	}

	pickDelegate(delegate: Delegate) {
		this.#picked.pick(delegate);
	}

	/** The user touched the rate field: it is no longer seeded from the loan */
	markEdited() {
		this.#userEdited = true;
	}

	/**
	 * What to send, or null when it can't be sent. The request, and with it
	 * the recipe, differs by what the loan is now (in a batch or not) and what
	 * is chosen.
	 */
	request(
		account: Address
	):
		| SwitchBatchManagerRequest
		| SetBatchManagerRequest
		| RemoveFromBatchRequest
		| AdjustInterestRateRequest
		| null {
		const trove = this.trove;
		const joining = this.#joining;
		const typed = this.#manualRateFraction;
		if (!this.isValid || !trove) return null;
		const branchId = this.loan.branchId;
		const troveId = this.loan.troveId;
		const shownFee = this.#shownFee;

		if (joining && this.isInBatch) {
			// Already delegated: setInterestBatchManager reverts for troves
			// in a batch — switching delegates goes through switchBatchManager
			return {
				recipeId: 'switchBatchManager',
				account,
				branchId,
				troveId,
				newBatchManager: joining.address,
				currentInterestRate: trove.interestRate,
				newInterestRate: joining.interestRate,
				shownFee
			};
		}
		if (joining) {
			// Join batch delegation
			return {
				recipeId: 'setBatchManager',
				account,
				branchId,
				troveId,
				batchManager: joining.address,
				shownFee
			};
		}
		if (typed === null) return null;
		if (this.isInBatch) {
			// Remove from batch, at a new rate or the batch's current one
			return {
				recipeId: 'removeFromBatch',
				account,
				branchId,
				troveId,
				newInterestRate: removeFromBatchRate(trove.interestRate, this.keepingRate, typed),
				shownFee
			};
		}
		// Simple rate adjustment, at exactly the typed rate
		return {
			recipeId: 'adjustInterestRate',
			account,
			branchId,
			troveId,
			newInterestRate: typed,
			shownFee
		};
	}
}

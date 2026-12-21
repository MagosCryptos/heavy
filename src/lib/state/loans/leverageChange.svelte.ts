// The Leverage tab's form: the target leverage on the slider, the swap quote
// it needs, where the position lands, and what holds the change back. The page
// kept all of it among its markup. Create it while the page initialises, as the
// effect inside needs: its $deriveds are then the page's, and a value read
// through one is shown.

import { maxUint256 } from 'viem';
import { saleLowersLtv } from '#lib/internals/protocol/rules.js';
import { wallet } from '#lib/state/index.js';
import type { Address } from '#lib/types/index.js';
import type { TxReviewItem, UpdateLeverageRequest } from '#lib/state/transactions/index.js';
import { toFloat } from '#lib/utils/decimal.js';
import { formatNumber } from '#lib/utils/format.js';
import { leverageLimits, leverageOf } from './leverage.js';
import { leverageChangeQuote, priceImpactInWords, swapLeftover } from './leverageQuotes.js';
import { LoanTab } from './loanTab.svelte.js';
import type { LoanScope } from './loanView.js';
import { assessPosition, ccrRestrictionFor } from './positionAssessment.js';
import {
	MIN_DEBT_BOLD,
	isBelowBatchFloor,
	isPastLiquidation,
	meetsMinDebt,
	riskAllowsSubmit
} from './positionChecks.js';
import { SwapCheck, judgeWayBack } from './swapCheck.svelte.js';
import { valueOfPredictedUpfrontFee } from './upfrontFee.svelte.js';

const E18 = 10n ** 18n;

export class LeverageChangeForm extends LoanTab {
	/** The leverage chosen on the slider; it follows the position until the user moves it */
	targetLeverage = $state(2.0);
	/** The acknowledgment a position in the at-risk zone asks for */
	acknowledged = $state(false);

	#userAdjusted = $state(false);
	// Leverage math is meaningless without a price, so adjustments are disabled
	// until a live price is available (hasPrice)
	readonly #collateralPrice = $derived(this.collateralPrice ?? 0);

	// The position in wei, from the trove itself rather than the display
	// floats; the flash loan is sized from it and the oracle's price as read
	readonly collWei = $derived(this.trove?.deposit ?? 0n);
	readonly debtWei = $derived(this.trove?.debt ?? 0n);

	// Current position values
	readonly currentLeverage = $derived(
		this.hasPrice && this.loan.collateralAmount > 0 && this.loan.debtAmount > 0
			? leverageOf(this.loan.collateralAmount, this.loan.debtAmount, this.#collateralPrice)
			: 1
	);

	// Min collateral ratio from the shared branch map (default 110%)
	readonly maxLeverage = $derived(leverageLimits(this.loan.branchId).max);

	// Calculate projected values
	readonly #leverageChange = $derived(this.targetLeverage - this.currentLeverage);
	readonly isIncreasing = $derived(this.#leverageChange > 0);
	readonly isDecreasing = $derived(this.#leverageChange < 0);
	readonly #direction = $derived<'up' | 'down'>(this.isIncreasing ? 'up' : 'down');

	// The collateral to flash-loan and swap. The target keeps the position's
	// equity (collateral value less debt) at the oracle price, so the target
	// collateral is leverage × equity / price. The slider moves in 0.1 steps,
	// which scale to bigint exactly through tenths.
	readonly #flashLoanAmount = $derived.by(() => {
		const priceWei = this.collateralPriceWei;
		if (priceWei === null || priceWei === 0n) return 0n;
		const equity = (this.collWei * priceWei) / E18 - this.debtWei;
		if (equity <= 0n) return 0n;
		const leverage = BigInt(Math.round(this.targetLeverage * 10)) * 10n ** 17n;
		const targetColl = (leverage * equity) / priceWei;
		return targetColl > this.collWei ? targetColl - this.collWei : this.collWei - targetColl;
	});

	// A zombie loan can't be levered: both directions adjust the trove under
	// the flash loan, which reverts TroveNotActive until the debt is restored.
	// Nor can one whose receiver isn't the leverage zapper (`leverable`, which
	// the layout reads): leverUp/DownTrove revert for any other.

	// The layout hides this tab for a trove the zapper can't lever and for a
	// zombie one, but that doesn't cover a direct URL, a reload, or a
	// redemption landing while the page is already open — so gate submission
	// here too.
	readonly #canAdjust = $derived(this.leverable === true && !this.isZombie);

	readonly hasSignificantChange = $derived(Math.abs(this.#leverageChange) >= 0.1);

	// The DEX quote for the swap, taken as the slider moves. The debt moves by
	// the quoted BOLD, not by the oracle value of the collateral: the pool's
	// price and depth decide it. Each quote carries the loan and the change it
	// was taken for, and only one that still matches is submitted, so nothing
	// read after an await can pair one loan's flash loan with another's. The
	// flash loan is sized as the quote is taken and travels with it: interest
	// moves it at every block, and a new quote is taken once a block.
	readonly #hasFlashLoan = $derived(this.#flashLoanAmount !== 0n);
	readonly quote = leverageChangeQuote(
		() => ({
			branchId: this.branchId,
			troveId: this.troveId,
			direction: this.#direction,
			leverage: this.targetLeverage
		}),
		() => this.#flashLoanAmount,
		() => this.#canAdjust && this.hasSignificantChange && this.#hasFlashLoan
	);
	readonly currentQuote = $derived(this.quote.current);
	// The oracle figures stand in until the quote is in
	readonly isEstimate = $derived(this.currentQuote === null);

	// Levering up adds debt, which is charged an upfront fee
	readonly #upfrontFee = valueOfPredictedUpfrontFee(() => {
		const q = this.currentQuote;
		if (!q || q.direction !== 'up') return null;
		return {
			operation: 'adjustDebt',
			branchId: q.branchId,
			troveId: q.troveId,
			debt: q.boldAmount
		};
	});

	// Where the position lands. Levering up borrows the quoted BOLD plus the
	// fee; levering down repays at least the quoted BOLD, so this is the most
	// debt it can leave. With a quote, its flash loan is the one sent.
	readonly #movedWei = $derived(this.currentQuote?.flashLoanAmount ?? this.#flashLoanAmount);
	readonly projectedCollWei = $derived(
		this.isIncreasing ? this.collWei + this.#movedWei : this.collWei - this.#movedWei
	);
	readonly #rawProjectedDebtWei = $derived.by(() => {
		const q = this.currentQuote;
		if (q) {
			return q.direction === 'up'
				? this.debtWei + q.boldAmount + (this.#upfrontFee.current ?? 0n)
				: this.debtWei - q.boldAmount;
		}
		const priceWei = this.collateralPriceWei;
		if (priceWei === null) return this.debtWei;
		const value = (this.#flashLoanAmount * priceWei) / E18;
		return this.isIncreasing ? this.debtWei + value : this.debtWei - value;
	});
	readonly #projectedDeposit = $derived(toFloat(this.projectedCollWei));
	readonly #rawProjectedDebt = $derived(toFloat(this.#rawProjectedDebtWei));

	// BorrowerOperations caps a repayment at `entireDebt - MIN_DEBT` instead of
	// reverting (`if (debtDecrease > maxRepayment) debtDecrease = maxRepayment`),
	// so a lever-down past the floor silently lands at 2,000 BOLD. Previewing
	// the unclamped figure promises a debt-free position the transaction will
	// not deliver — at 1x it reads as exactly 0 debt and 0% LTV.
	readonly hitsMinDebtFloor = $derived(
		this.isDecreasing && !meetsMinDebt(this.#rawProjectedDebtWei)
	);
	readonly #projectedDebt = $derived(
		this.hitsMinDebtFloor ? MIN_DEBT_BOLD : this.#rawProjectedDebt
	);

	// Projected LTV and risk
	readonly projectedLtv = $derived(
		this.#projectedDeposit * this.#collateralPrice > 0
			? this.#projectedDebt / (this.#projectedDeposit * this.#collateralPrice)
			: 0
	);
	// The position as the lever would leave it, and as it stands now
	readonly projected = $derived(
		assessPosition({
			branchId: this.loan.branchId,
			collateral: this.#projectedDeposit,
			debt: this.#projectedDebt,
			price: this.collateralPrice
		})
	);
	// The debt the preview shows: exact, or the floor a lever down stops at
	readonly projectedDebtValue = $derived(
		this.hitsMinDebtFloor ? MIN_DEBT_BOLD : this.#rawProjectedDebtWei
	);
	/**
	 * The leverage the change lands at: the quote's, which is the slider's
	 * target only when the swap fills at the oracle price. Null when it can't
	 * be told.
	 */
	readonly projectedLeverage = $derived.by(() => {
		if (!this.hasPrice || this.#projectedDeposit <= 0) return null;
		const leverage = leverageOf(this.#projectedDeposit, this.#projectedDebt, this.#collateralPrice);
		return Number.isFinite(leverage) ? leverage : null;
	});

	// Where the position stands now, for the before side of the preview
	readonly currentLtv = $derived(
		this.hasPrice && this.loan.collateralAmount > 0
			? this.loan.debtAmount / (this.loan.collateralAmount * this.#collateralPrice)
			: null
	);
	readonly current = $derived(
		assessPosition({
			branchId: this.loan.branchId,
			collateral: this.loan.collateralAmount,
			debt: this.loan.debtAmount,
			price: this.collateralPrice
		})
	);

	// What the swap gives up against the oracle, in either direction: the
	// zapper swaps at whatever the pool quotes, so the form judges the quote
	readonly swap = new SwapCheck(() => {
		const q = this.currentQuote;
		return q === null
			? null
			: {
					sells: q.direction === 'down',
					collateral: q.flashLoanAmount,
					bold: q.boldAmount,
					price: this.collateralPriceWei
				};
	});

	/**
	 * The way back from a lever up, beside the way in: what selling the
	 * collateral it buys would give up now. Null for a lever down, which is
	 * that sale
	 */
	readonly wayBack = $derived(judgeWayBack(this.currentQuote, this.collateralPriceWei));

	/**
	 * A lever down whose sale returns too little to lower the LTV: it would
	 * leave the loan with less collateral and at more risk than it has, which
	 * is no lever down, so it is refused
	 */
	readonly raisesLtv = $derived.by(() => {
		const q = this.currentQuote;
		return (
			q !== null &&
			q.direction === 'down' &&
			!saleLowersLtv({ deposit: this.collWei, debt: this.debtWei }, q.flashLoanAmount, q.boldAmount)
		);
	});

	// Levering up asks for the same acknowledgment as opening at that risk,
	// and is blocked past the liquidation threshold. A lever down that is sent
	// lowers the LTV (`raisesLtv`), so it is not asked about the risk it
	// leaves; one that still ends past liquidation is refused, as the contract
	// refuses it (ICRBelowMCR).
	readonly status = $derived(
		this.isIncreasing || isPastLiquidation(this.projected.status) ? this.projected.status : null
	);
	/**
	 * Whether what the swap gives up is said, and accepted where it has to be:
	 * not for a change refused for where it would leave the loan, which has
	 * nothing to accept
	 */
	readonly showsSwapLoss = $derived(
		this.hasSignificantChange && !this.raisesLtv && !isPastLiquidation(this.status)
	);

	// A trove in a batch is held to MCR + BCR after any adjustment, in either
	// direction. The slider's maximum already stops at or under it (the 91.67%
	// at-risk cap), but the quote and the fee can carry the debt past it.
	readonly #isInBatch = $derived(this.trove?.isInBatch === true);
	readonly belowBatchFloor = $derived(
		isBelowBatchFloor(
			this.#isInBatch && this.hasSignificantChange,
			this.hasPrice ? this.#projectedDeposit * this.#collateralPrice : null,
			this.#projectedDebt,
			this.loan.branchId
		)
	);
	/** The batch's extra margin as the reason, unless the position is past liquidation, which says more */
	readonly showsBatchFloor = $derived(this.belowBatchFloor && !isPastLiquidation(this.status));

	// The branch's collateral-ratio rules, judged on the quote (:1409). In
	// Safety Mode a lever up borrows, which is refused unless it brings the
	// branch back to CCR (it never does: the new debt is worth about as much
	// as the collateral it buys). A lever down sells collateral to repay, and
	// is refused unless the sale returns at least the collateral's oracle
	// value; it is judged on the quote's least return, the worst case the
	// contract can see. In normal mode, nothing may push the branch under CCR.
	readonly ccrBlock = $derived.by(() => {
		const q = this.currentQuote;
		if (!q || !this.hasSignificantChange) return null;
		return q.direction === 'up'
			? ccrRestrictionFor('adjust', this.loan.branchId, {
					collIncrease: q.flashLoanAmount,
					debtIncrease: q.boldAmount,
					upfrontFee: this.#upfrontFee.current ?? 0n
				})
			: ccrRestrictionFor(
					'adjust',
					this.loan.branchId,
					{ collDecrease: q.flashLoanAmount, debtDecrease: q.boldAmount },
					{ swap: true }
				);
	});

	/** Whether the change may be sent */
	readonly isValid = $derived(
		wallet.isConnected &&
			// The flash loan is sized from the loan's debt and collateral
			this.liveFigures &&
			this.#canAdjust &&
			this.hasPrice &&
			this.hasSignificantChange &&
			this.currentQuote !== null &&
			!this.hitsMinDebtFloor &&
			this.targetLeverage >= 1 &&
			this.targetLeverage <= this.maxLeverage &&
			riskAllowsSubmit(this.status, this.acknowledged) &&
			this.swap.allowsSubmit &&
			!this.raisesLtv &&
			!this.belowBatchFloor &&
			this.ccrBlock === null
	);

	constructor(scope: () => LoanScope) {
		super(scope);

		// Track the slider to the current position until the user touches it —
		// currentLeverage keeps updating with every price refresh, and snapping
		// the slider back would discard the user's chosen target
		$effect(() => {
			if (
				!this.#userAdjusted &&
				this.currentLeverage > 1 &&
				Number.isFinite(this.currentLeverage)
			) {
				this.targetLeverage = Math.round(this.currentLeverage * 10) / 10;
			}
		});
	}

	/** The user moved the slider: it no longer follows the position */
	markAdjusted() {
		this.#userAdjusted = true;
	}

	/** Pick a leverage by a means other than the slider (a liquidation price typed) */
	setTarget(leverage: number) {
		this.targetLeverage = leverage;
		this.#userAdjusted = true;
	}

	/** After the change was confirmed: the slider follows the new leverage again */
	reset() {
		this.#userAdjusted = false;
		this.acknowledged = false;
		this.swap.reset();
	}

	/**
	 * What to send and the figures it signs, from the quote on screen, taken
	 * for this loan and this change; null when it can't be sent. It reads
	 * nothing asynchronously: no await between the quote and the flow.
	 */
	request(account: Address): { request: UpdateLeverageRequest; review: TxReviewItem[] } | null {
		const q = this.currentQuote;
		if (!this.isValid || !this.trove || !q) return null;
		const symbol = this.loan.collateralSymbol;
		const request: UpdateLeverageRequest =
			q.direction === 'up'
				? {
						recipeId: 'updateLeverage',
						account,
						branchId: q.branchId,
						troveId: q.troveId,
						direction: 'up',
						flashLoanAmount: q.flashLoanAmount,
						// Borrow enough BOLD to buy the flash-loaned collateral
						boldAmount: q.boldAmount,
						// Upstream parity (MAX_UPFRONT_FEE): a fixed cap causes
						// spurious UpfrontFeeTooHigh reverts on large adjustments
						maxUpfrontFee: maxUint256
					}
				: {
						recipeId: 'updateLeverage',
						account,
						branchId: q.branchId,
						troveId: q.troveId,
						direction: 'down',
						flashLoanAmount: q.flashLoanAmount,
						// Sell the flash-loaned collateral for at least this much BOLD
						minBoldAmount: q.boldAmount
					};
		return {
			request,
			// The figures this quote signs, once more before the wallet. A
			// lever down repays at least the quoted BOLD, so its debt is a
			// ceiling.
			review: [
				{
					label: 'Collateral',
					value: `${formatNumber(this.loan.collateralAmount, 4)} → ${formatNumber(this.#projectedDeposit, 4)} ${symbol}`
				},
				{
					label: q.direction === 'up' ? 'Debt' : 'Debt, at most',
					value: `${formatNumber(this.loan.debtAmount)} → ${formatNumber(this.#projectedDebt)} BOLD`
				},
				{ label: 'Price impact', value: priceImpactInWords(q.priceImpact) },
				{ label: 'Swap vs oracle price', value: this.swap.inWords ?? '—' },
				...(q.direction === 'up' ? [swapLeftover(q.branchId, symbol)] : []),
				{ label: 'Loan to value', value: `${formatNumber(this.projectedLtv * 100, 1)}%` },
				{
					label: 'Liquidation price',
					value:
						this.projected.liquidationPrice === null
							? '—'
							: `$${formatNumber(this.projected.liquidationPrice)}`
				}
			]
		};
	}
}

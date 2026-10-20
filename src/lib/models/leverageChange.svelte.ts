// The Leverage tab's form: the target leverage on the slider, the swap quote
// it needs, where the position lands, and what holds the change back. The page
// kept all of it among its markup. Create it while the page initialises, as the
// quote and the effect inside need.

import { maxUint256 } from 'viem';
import { prices, wallet } from '#lib/stores/index.js';
import type { Address, CollateralSymbol } from '#lib/types/index.js';
import type { TxReviewItem, UpdateLeverageRequest } from '#lib/transactions/types.js';
import { toFloat } from '#lib/utils/decimal.js';
import { formatNumber } from '#lib/utils/format.js';
import { leverageLimits, leverageOf } from './leverage.js';
import { leverageChangeQuote } from './leverageQuotes.js';
import type { LoanScope } from './loanView.js';
import { assessPosition, ccrRestrictionFor } from './positionAssessment.js';
import {
	MIN_DEBT_BOLD,
	isBelowBatchFloor,
	isPastLiquidation,
	meetsMinDebt,
	riskAllowsSubmit
} from './positionChecks.js';
import { predictedUpfrontFee } from './upfrontFee.svelte.js';

const E18 = 10n ** 18n;

export class LeverageChangeForm {
	/** The leverage chosen on the slider; it follows the position until the user moves it */
	targetLeverage = $state(2.0);
	/** The acknowledgment a position in the at-risk zone asks for */
	acknowledged = $state(false);

	#userAdjusted = $state(false);
	readonly #scope: () => LoanScope;
	readonly #trove = $derived.by(() => this.#scope().trove);
	readonly #liveFigures = $derived.by(() => this.#scope().liveFigures);

	readonly loan = $derived.by(() => this.#scope().loan);
	readonly hasTrove = $derived(this.#trove !== null);

	// Get price from store; leverage math is meaningless without it, so
	// adjustments are disabled until a live price is available
	readonly livePrice = $derived(
		prices.getPrice(this.loan.collateralSymbol as CollateralSymbol) ?? null
	);
	readonly hasPrice = $derived(this.livePrice !== null);
	readonly #collateralPrice = $derived(this.livePrice ?? 0);

	// The position in wei, from the trove itself rather than the display
	// floats, and the oracle's price as it was read (18 decimals, not rebuilt
	// from the display float), to size the flash loan
	readonly collWei = $derived(this.#trove?.deposit ?? 0n);
	readonly debtWei = $derived(this.#trove?.debt ?? 0n);
	readonly #priceWei = $derived(
		prices.getRawPrice(this.loan.collateralSymbol as CollateralSymbol) ?? null
	);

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
		const priceWei = this.#priceWei;
		if (priceWei === null || priceWei === 0n) return 0n;
		const equity = (this.collWei * priceWei) / E18 - this.debtWei;
		if (equity <= 0n) return 0n;
		const leverage = BigInt(Math.round(this.targetLeverage * 10)) * 10n ** 17n;
		const targetColl = (leverage * equity) / priceWei;
		return targetColl > this.collWei ? targetColl - this.collWei : this.collWei - targetColl;
	});

	// A redemption that pushed debt under MIN_DEBT leaves the trove zombie, and
	// both lever directions adjust the trove under the flash loan — which
	// reverts TroveNotActive until the debt is restored.
	readonly isZombie = $derived(this.#trove?.isZombie === true);

	// Only a trove whose receiver is the leverage zapper can be levered (the
	// layout reads it); leverUp/DownTrove revert for any other
	readonly leverable = $derived.by(() => this.#scope().leverable);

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
	// read after an await can pair one loan's flash loan with another's.
	readonly quote = leverageChangeQuote(
		() => ({
			branchId: this.loan.branchId,
			troveId: this.loan.troveId,
			direction: this.#direction,
			flashLoanAmount: this.#flashLoanAmount
		}),
		() => this.#canAdjust && this.hasSignificantChange && this.#flashLoanAmount !== 0n
	);
	readonly currentQuote = $derived(this.quote.current);
	// The oracle figures stand in until the quote is in
	readonly isEstimate = $derived(this.currentQuote === null);

	// Levering up adds debt, which is charged an upfront fee
	readonly #upfrontFee = predictedUpfrontFee(() => {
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
	// debt it can leave.
	readonly projectedCollWei = $derived(
		this.isIncreasing ? this.collWei + this.#flashLoanAmount : this.collWei - this.#flashLoanAmount
	);
	readonly #rawProjectedDebtWei = $derived.by(() => {
		const q = this.currentQuote;
		if (q) {
			return q.direction === 'up'
				? this.debtWei + q.boldAmount + (this.#upfrontFee.current ?? 0n)
				: this.debtWei - q.boldAmount;
		}
		const priceWei = this.#priceWei;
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
	readonly hitsMinDebtFloor = $derived(this.isDecreasing && !meetsMinDebt(this.#rawProjectedDebt));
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
			price: this.livePrice
		})
	);
	// The debt the preview shows: exact, or the floor a lever down stops at
	readonly projectedDebtValue = $derived(
		this.hitsMinDebtFloor ? MIN_DEBT_BOLD : this.#rawProjectedDebtWei
	);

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
			price: this.livePrice
		})
	);

	// Levering up asks for the same acknowledgment as opening at that risk,
	// and is blocked past the liquidation threshold. Levering down only
	// lowers the risk, so it is never held back for it.
	readonly status = $derived(this.isIncreasing ? this.projected.status : null);

	// A trove in a batch is held to MCR + BCR after any adjustment, in either
	// direction. The slider's maximum already stops at or under it (the 91.67%
	// at-risk cap), but the quote and the fee can carry the debt past it.
	readonly #isInBatch = $derived(this.#trove?.isInBatch === true);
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
			this.#liveFigures &&
			this.#canAdjust &&
			this.hasPrice &&
			this.hasSignificantChange &&
			this.currentQuote !== null &&
			!this.hitsMinDebtFloor &&
			this.targetLeverage >= 1 &&
			this.targetLeverage <= this.maxLeverage &&
			riskAllowsSubmit(this.status, this.acknowledged) &&
			!this.belowBatchFloor &&
			this.ccrBlock === null
	);

	constructor(scope: () => LoanScope) {
		this.#scope = scope;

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
	}

	/**
	 * What to send and the figures it signs, from the quote on screen, taken
	 * for this loan and this change; null when it can't be sent. It reads
	 * nothing asynchronously: no await between the quote and the flow.
	 */
	request(account: Address): { request: UpdateLeverageRequest; review: TxReviewItem[] } | null {
		const q = this.currentQuote;
		if (!this.isValid || !this.#trove || !q) return null;
		const symbol = this.loan.collateralSymbol;
		const request: UpdateLeverageRequest =
			q.direction === 'up'
				? {
						flowId: 'updateLeverage',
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
						flowId: 'updateLeverage',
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
				{ label: 'Price impact', value: `${formatNumber(q.priceImpact * 100)}%` },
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

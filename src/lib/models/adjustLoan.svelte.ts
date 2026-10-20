// The Update Loan tab's form: the collateral added or removed and the debt
// borrowed or repaid, the loan before and after, and what holds the change
// back. The page kept all of it among its markup. Create it while the page
// initialises, as the AsyncValues inside need.

import { formatEther, maxUint256, parseEther } from 'viem';
import { prices, wallet } from '#lib/stores/index.js';
import type { Address, CollateralSymbol } from '#lib/types/index.js';
import type { AdjustTroveRequest } from '#lib/transactions/types.js';
import {
	INVALID_NUMBER_MESSAGE,
	isInvalidNumber,
	parseDecimal,
	toFloat
} from '#lib/utils/decimal.js';
import { exceedsBalance, insufficientBalanceMessage } from './balanceChecks.js';
import { walletBoldBalance, walletCollateralBalance } from './balances.svelte.js';
import type { LoanScope } from './loanView.js';
import { assessPosition, ccrRestrictionFor } from './positionAssessment.js';
import {
	MIN_DEBT_BOLD,
	maxCollateralRemoval,
	meetsMinCollateralRatio,
	meetsMinDebt,
	riskAllowsSubmit
} from './positionChecks.js';
import { predictedUpfrontFee } from './upfrontFee.svelte.js';

const MIN_DEBT_WEI = parseEther(String(MIN_DEBT_BOLD));

export class AdjustLoanForm {
	/** Adding collateral and borrowing, or removing collateral and repaying */
	mode = $state<'add' | 'remove'>('add');
	/** What the user typed */
	collateralAmount = $state('');
	debtAmount = $state('');
	/** The acknowledgment a position in the at-risk zone asks for */
	acknowledged = $state(false);

	readonly #scope: () => LoanScope;
	readonly #trove = $derived.by(() => this.#scope().trove);
	readonly #liveFigures = $derived.by(() => this.#scope().liveFigures);

	readonly loan = $derived.by(() => this.#scope().loan);
	// The layout falls back to mock data when no trove is loaded — never
	// submit a transaction built from it
	readonly hasTrove = $derived(this.#trove !== null);

	// Without a live price the preview math would be fiction — the values
	// show as unknown and submission is disabled until a price arrives
	readonly collateralPrice = $derived(
		prices.getPrice(this.loan.collateralSymbol as CollateralSymbol) ?? null
	);
	readonly hasPrice = $derived(this.collateralPrice !== null);

	// What the user typed, parsed exactly; null when a field isn't a number.
	// The transaction uses these; the floats below drive the preview.
	readonly #collateralWei = $derived(parseDecimal(this.collateralAmount));
	readonly #debtWei = $derived(parseDecimal(this.debtAmount));
	readonly #hasInvalidInput = $derived(
		isInvalidNumber(this.collateralAmount) || isInvalidNumber(this.debtAmount)
	);

	readonly #collateralChange = $derived(
		this.#collateralWei === null ? 0 : toFloat(this.#collateralWei)
	);
	readonly #debtChange = $derived(this.#debtWei === null ? 0 : toFloat(this.#debtWei));

	readonly newCollateral = $derived(
		this.mode === 'add'
			? this.loan.collateralAmount + this.#collateralChange
			: this.loan.collateralAmount - this.#collateralChange
	);

	// Predicted one-time upfront fee for a debt increase (~7 days of interest),
	// read from HintHelpers. Display-only — maxUpfrontFee stays maxUint256,
	// matching the reference. Only debt increases (mode 'add') incur it; null
	// whenever unavailable so it never blocks submission.
	readonly upfrontFee = predictedUpfrontFee(() => {
		const debtBn = this.#debtWei;
		if (!(this.hasTrove && this.mode === 'add' && debtBn !== null && debtBn > 0n)) return null;
		return {
			operation: 'adjustDebt',
			branchId: this.loan.branchId,
			troveId: this.loan.troveId,
			debt: debtBn
		};
	});

	// A debt increase also adds the upfront fee, and the protocol checks the
	// collateral ratio against the debt with it
	readonly newDebt = $derived(
		this.mode === 'add'
			? this.loan.debtAmount +
					this.#debtChange +
					(this.upfrontFee.current === null ? 0 : toFloat(this.upfrontFee.current))
			: this.loan.debtAmount - this.#debtChange
	);

	readonly #newCollateralValue = $derived(
		this.collateralPrice !== null ? this.newCollateral * this.collateralPrice : null
	);
	// The loan before and after the change on screen. Withdrawing all the
	// collateral against debt is liquidatable, not "low".
	readonly positionNow = $derived(
		assessPosition({
			branchId: this.loan.branchId,
			collateral: this.loan.collateralAmount,
			debt: this.loan.debtAmount,
			price: this.collateralPrice
		})
	);
	readonly positionAfter = $derived(
		assessPosition({
			branchId: this.loan.branchId,
			collateral: this.newCollateral,
			debt: this.newDebt,
			price: this.collateralPrice
		})
	);

	// The position before and after, exact from the trove's own amounts. The
	// placeholder shown before a trove loads has only the display floats.
	readonly currentCollateralValue = $derived(this.#trove?.deposit ?? this.loan.collateralAmount);
	readonly currentDebtValue = $derived(this.#trove?.debt ?? this.loan.debtAmount);
	readonly newCollateralValueExact = $derived.by(() => {
		const trove = this.#trove;
		if (!trove) return this.newCollateral;
		const change = this.#collateralWei ?? 0n;
		return this.mode === 'add' ? trove.deposit + change : trove.deposit - change;
	});
	readonly newDebtValueExact = $derived.by(() => {
		const trove = this.#trove;
		if (!trove) return this.newDebt;
		const change = this.#debtWei ?? 0n;
		return this.mode === 'add'
			? trove.debt + change + (this.upfrontFee.current ?? 0n)
			: trove.debt - change;
	});

	// Borrowing or withdrawing into the at-risk zone asks for the same
	// acknowledgment as opening there. A change that lowers the LTV isn't held
	// back for it; a position past liquidation is refused either way.
	readonly #raisesRisk = $derived(
		this.positionAfter.ltv === null || this.positionNow.ltv === null
			? this.newDebt > 0
			: this.positionAfter.ltv > this.positionNow.ltv
	);
	// Removing more than the loan holds has its own message; it isn't an
	// "underwater" position
	readonly #overdrawn = $derived(this.newCollateral < 0 || this.newDebt < 0);
	readonly shownStatus = $derived(
		this.#overdrawn || (this.positionAfter.status === 'at-risk' && !this.#raisesRisk)
			? null
			: this.positionAfter.status
	);

	/** Removing more collateral than the loan holds */
	readonly overRemoval = $derived(this.mode === 'remove' && this.newCollateral < 0);
	/** Repaying more debt than the loan owes */
	readonly overRepayment = $derived(this.mode === 'remove' && this.newDebt < 0);

	// What the change takes from the wallet: the collateral added (ETH on the
	// ETH branch, which the zapper wraps), or the BOLD repaid
	readonly #collateralBalance = walletCollateralBalance(
		() => this.loan.branchId,
		() => this.hasTrove && this.mode === 'add'
	);
	readonly #boldBalance = walletBoldBalance({
		when: () => this.hasTrove && this.mode === 'remove'
	});

	readonly collateralError = $derived.by(() => {
		if (isInvalidNumber(this.collateralAmount)) return INVALID_NUMBER_MESSAGE;
		if (
			this.mode === 'add' &&
			exceedsBalance(this.#collateralWei, this.#collateralBalance.current)
		) {
			return insufficientBalanceMessage(this.loan.collateralSymbol);
		}
		return '';
	});
	readonly debtError = $derived.by(() => {
		if (isInvalidNumber(this.debtAmount)) return INVALID_NUMBER_MESSAGE;
		if (this.mode === 'remove' && exceedsBalance(this.#debtWei, this.#boldBalance.current)) {
			return insufficientBalanceMessage('BOLD');
		}
		return '';
	});

	// The most that can be repaid here: the loan keeps at least the minimum
	// debt (repaying it all is closing), and no more than the wallet holds.
	// A full-debt Max left 0 debt, which the form refused without saying why.
	readonly maxRepay = $derived.by(() => {
		const trove = this.#trove;
		if (!trove || trove.debt <= MIN_DEBT_WEI) return '';
		const repayable = trove.debt - MIN_DEBT_WEI;
		const balance = this.#boldBalance.current;
		return formatEther(balance !== null && balance < repayable ? balance : repayable);
	});

	// The most collateral that can leave: what keeps the loan at its minimum
	// collateral ratio (MCR, plus BCR in a batch), with 0.1% to spare for a price
	// that moves before the withdrawal lands, after the repayment typed beside
	// it. The whole deposit is withdrawable only when no debt is left, and the
	// loan keeps some. Max used to be the whole deposit, which the ratio check
	// then refused. Nothing is offered without a price to measure by.
	readonly maxRemoval = $derived.by(() => {
		const trove = this.#trove;
		const price = prices.getRawPrice(this.loan.collateralSymbol as CollateralSymbol);
		if (!trove || price === undefined || price === 0n) return '';
		const removable = maxCollateralRemoval({
			deposit: trove.deposit,
			remainingDebt: trove.debt - (this.#debtWei ?? 0n),
			price,
			branchId: this.loan.branchId,
			inBatch: this.#isInBatch
		});
		return removable === null ? '' : formatEther(removable);
	});

	/** Whether the typed change moves anything: the risk acknowledgment and the messages wait for it */
	readonly hasAnyChange = $derived(this.#collateralChange > 0 || this.#debtChange > 0);

	readonly #isValidRemoval = $derived(
		this.mode !== 'remove' || (this.newCollateral >= 0 && this.newDebt >= 0)
	);

	// A trove in a batch is held to MCR + BCR after any adjustment
	readonly #isInBatch = $derived(this.#trove?.isInBatch === true);

	// A redemption left the debt under the minimum. Every adjustment has to
	// bring it back over (adding collateral alone, or repaying, reverts), so
	// the only ways out are borrowing or closing.
	readonly #isZombie = $derived(this.#trove?.isZombie === true);
	// Said next to the disabled button rather than left for the user to guess
	readonly minDebtMessage = $derived(
		this.hasAnyChange && this.newDebt >= 0 && !meetsMinDebt(this.newDebt)
			? this.#isZombie
				? `Borrow enough to bring the debt back to at least ${MIN_DEBT_BOLD.toLocaleString('en-US')} BOLD, or close the loan.`
				: `A loan keeps at least ${MIN_DEBT_BOLD.toLocaleString('en-US')} BOLD of debt. To repay all of it, close the loan.`
			: null
	);

	// The resulting position must clear the branch MCR (MCR + BCR in a batch)
	// and the 2000 BOLD debt floor; adjustTrove reverts otherwise. A full
	// repay must go through Close, so a sub-floor remaining debt is invalid
	// here.
	readonly #meetsCollateralRatio = $derived(
		this.#newCollateralValue !== null &&
			meetsMinCollateralRatio(
				this.#newCollateralValue,
				this.newDebt,
				this.loan.branchId,
				this.#isInBatch
			)
	);
	readonly #isValidResultingPosition = $derived(
		meetsMinDebt(this.newDebt) && this.#meetsCollateralRatio
	);
	// Above MCR but under the batch's extra margin: the generic risk copy
	// doesn't explain the block
	readonly belowBatchFloor = $derived(
		this.#isInBatch &&
			this.#newCollateralValue !== null &&
			!this.#meetsCollateralRatio &&
			meetsMinCollateralRatio(this.#newCollateralValue, this.newDebt, this.loan.branchId)
	);

	// The branch's collateral-ratio rules (BorrowerOperations :1409). In Safety
	// Mode, borrowing more only if it brings the branch back to CCR, and a
	// withdrawal only with a repayment worth as much; otherwise, nothing that
	// pushes the branch under CCR.
	readonly ccrBlock = $derived(
		this.hasTrove && this.hasAnyChange && !this.#hasInvalidInput
			? ccrRestrictionFor(
					'adjust',
					this.loan.branchId,
					this.mode === 'add'
						? {
								collIncrease: this.#collateralWei ?? 0n,
								debtIncrease: this.#debtWei ?? 0n,
								upfrontFee: this.upfrontFee.current ?? 0n
							}
						: { collDecrease: this.#collateralWei ?? 0n, debtDecrease: this.#debtWei ?? 0n }
				)
			: null
	);

	/** Whether the change may be sent */
	readonly isValid = $derived(
		wallet.isConnected &&
			this.hasTrove &&
			// The checks above run on the loan's debt and collateral
			this.#liveFigures &&
			this.hasPrice &&
			this.hasAnyChange &&
			!this.#hasInvalidInput &&
			this.collateralError === '' &&
			this.debtError === '' &&
			riskAllowsSubmit(this.shownStatus, this.acknowledged) &&
			this.#isValidRemoval &&
			this.#isValidResultingPosition &&
			this.ccrBlock === null
	);

	constructor(scope: () => LoanScope) {
		this.#scope = scope;
	}

	/** After the change was confirmed: what was typed is spent */
	reset() {
		this.collateralAmount = '';
		this.debtAmount = '';
		this.acknowledged = false;
	}

	/** What to send, or null when it can't be sent */
	request(account: Address): AdjustTroveRequest | null {
		if (!this.isValid) return null;
		// Exact changes as typed; positive = adding, negative = removing
		const collateralChange = this.#collateralWei ?? 0n;
		const debtChange = this.#debtWei ?? 0n;
		return {
			flowId: 'adjustTrove',
			account,
			branchId: this.loan.branchId,
			troveId: this.loan.troveId,
			collateralChange: this.mode === 'add' ? collateralChange : -collateralChange,
			debtChange: this.mode === 'add' ? debtChange : -debtChange,
			maxUpfrontFee: maxUint256
		};
	}
}

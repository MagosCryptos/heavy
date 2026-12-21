// The Close tab's form: what closing repays and returns, how it is repaid
// (from the wallet's BOLD, or from the collateral), the quote that takes, and
// the request built from the chain as it is when the user confirms. The page
// kept all of it among its markup. Create it while the page initialises: its
// $deriveds are then the page's, and a value read through one is shown.

import { FlashLoanTooLargeError } from '#lib/internals/leverage/flashLoans.js';
import { InsufficientLiquidityError } from '#lib/internals/leverage/quotes.js';
import { closeBoldNeeded, judgeSwap } from '#lib/internals/protocol/rules.js';
import { prices, shutdown, wallet } from '#lib/state/index.js';
import type { Address, BranchId, CollateralSymbol } from '#lib/types/index.js';
import type {
	CloseLeverageRequest,
	CloseTroveRequest,
	TxReviewItem
} from '#lib/state/transactions/index.js';
import { toFloat } from '#lib/utils/decimal.js';
import { formatNumber } from '#lib/utils/format.js';
import { Web3Value } from '#lib/web3state/index.js';
import { GAS_DEPOSIT_ETH } from '../account/balanceChecks.js';
import { isWethBranch } from '../deployment/deployment.js';
import { valueOfLatestTroveData } from './latestTrove.svelte.js';
import { quoteCloseFromCollateral } from './leverageQuotes.js';
import { LoanTab } from './loanTab.svelte.js';
import { ccrRestrictionFor } from './positionAssessment.js';
import { SwapCheck, swapInWords, swapRate } from './swapCheck.svelte.js';

// Interest adds to the debt every block, so a page left open drifts from
// what a close would repay: it is read again once a block. Submitting reads
// it again either way.

// Repaying from the wallet burns the entire debt as of the block the close
// lands in, so the wallet needs a little more than the debt on screen, but on a
// branch that has shut down, where interest has stopped (closeBoldNeeded).
// Short of it, an ETH-branch close would pay for its approval and then revert.

const amountOf = (wei: bigint, places: number) => formatNumber(toFloat(wei), places);

export class CloseLoanForm extends LoanTab {
	/** The user's confirmation that a close can't be undone */
	confirmed = $state(false);
	/** What the form itself refuses at submit; a start that fails is the flow's error */
	closeError = $state('');

	// Live on-chain trove state: the close flow repays the ENTIRE debt
	// (principal + accrued interest + redistribution gains), so the
	// displayed repay amount comes from the same on-chain read. Read again
	// once a block, and the last read stays up while a newer one loads.
	readonly #latestTrove = valueOfLatestTroveData(() =>
		this.hasTrove ? { collateralIndex: this.branchId, troveId: this.troveId } : null
	);
	readonly #latestDebt = $derived(this.#latestTrove.current);
	readonly #debtKnown = $derived(this.#latestDebt !== null);

	// What the entire debt is made of. The contract adds exactly these four
	// (TroveManager._getLatestTroveData), so the rows sum to the total. The
	// entire debt shown as "Principal" with the interest added on top would
	// count the interest twice.
	readonly debtBreakdown = $derived.by(() => {
		const latestDebt = this.#latestDebt;
		if (latestDebt === null) return null;
		const rows = [
			{ label: 'Recorded Debt', value: latestDebt.recordedDebt },
			{ label: 'Accrued Interest', value: latestDebt.accruedInterest }
		];
		if (latestDebt.accruedBatchManagementFee > 0n) {
			rows.push({ label: 'Batch Management Fee', value: latestDebt.accruedBatchManagementFee });
		}
		if (latestDebt.redistBoldDebtGain > 0n) {
			rows.push({ label: 'Redistributed Debt', value: latestDebt.redistBoldDebtGain });
		}
		return rows;
	});

	// Exact once the on-chain read lands, so the breakdown rows add up to it
	readonly totalDebt = $derived(
		this.#latestDebt !== null ? this.#latestDebt.entireDebt : this.loan.debtAmount
	);
	// The price only decorates the USD estimate — closing itself never needs it

	// A leveraged trove holds no BOLD to repay with, so the plain closeTrove
	// path (which pulls BOLD from the wallet) is unusable for it. Offer a
	// "repay from collateral" close that flash-loans collateral, swaps it to
	// BOLD to clear the debt, and returns the rest — defaulting on for a loan
	// shown as a multiply position, as the reference frontend does. Only a
	// loan the leverage zapper receives can be closed that way
	// (`closeTroveFromCollateral` requires it), so for any other the page
	// offers no such choice, and nothing ticked before that was known stands:
	// the page quoted, enabled its button, and the recipe then refused.
	#repayOverride = $state<boolean | null>(null);
	readonly repayFromCollateral = $derived(
		this.leverable === true && (this.#repayOverride ?? this.loanMode === 'multiply')
	);

	// Live quote for the collateral-repay path: the collateral to flash-loan
	// (ExchangeHelpersV2 quote for debt + slippage) and the collateral left for
	// the user (entireColl − flashLoan). 'unviable' means the exchange asks
	// more collateral for the debt than the trove holds, so it cannot be
	// closed this way: a thin pool does that to a healthy loan too.
	// It takes the debt as read when it is quoted: interest moves the debt at
	// every block, which as an input would start the quote over each time, so
	// it is quoted again once a block instead, keeping the last until then.
	readonly #quote = new Web3Value({
		label: 'quote collateral-repay close',
		forgetUnshown: true,
		// The quote for the loan on screen, at the debt as it was last read
		read: async (branchId: BranchId, _troveId: string) => {
			const latestDebt = this.#latestDebt;
			if (latestDebt === null) throw new Error('The loan’s debt has not been read');
			return quoteCloseFromCollateral(latestDebt.entireDebt, latestDebt.entireColl, branchId);
		},
		of: () =>
			this.repayFromCollateral && this.hasTrove && this.#debtKnown
				? [this.branchId, this.troveId]
				: null
	});
	readonly #closeQuote = $derived(this.#quote.current === 'unviable' ? null : this.#quote.current);
	/**
	 * What Balancer holds of the collateral, when that is less than the close's
	 * flash loan: the most it can lend. Null otherwise
	 */
	readonly flashLoanLimit = $derived(
		this.#quote.error instanceof FlashLoanTooLargeError ? this.#quote.error.available : null
	);
	readonly quoteState = $derived(
		this.#quote.loading
			? 'loading'
			: this.flashLoanLimit !== null
				? 'flashLoanTooLarge'
				: this.#quote.error instanceof InsufficientLiquidityError
					? 'noLiquidity'
					: this.#quote.error
						? 'error'
						: this.#quote.current === 'unviable'
							? 'unviable'
							: 'idle'
	);

	// What that sale gives up against the oracle: the zapper sells at whatever
	// the pool quotes, so the form judges the quote, and a close that gives up
	// enough is sent only once the user has accepted it. There is a quote only
	// while the close is paid from the collateral.
	readonly swap = new SwapCheck(() =>
		this.#closeQuote === null ? null : this.#saleOf(this.#closeQuote)
	);

	/** The sale a quote is of, in `judgeSwap`'s terms */
	#saleOf(quote: { flashLoanAmount: bigint; boldAmount: bigint }) {
		return {
			sells: true,
			collateral: quote.flashLoanAmount,
			bold: quote.boldAmount,
			price: this.collateralPriceWei,
			oracleFailed: prices.oracleFailed(this.loan.collateralSymbol as CollateralSymbol)
		};
	}

	/** The quote is in and there is no price to judge its sale by, so it is not sent */
	readonly saleUnjudged = $derived(this.#closeQuote !== null && this.swap.judged === null);

	// Collateral the user actually receives back: for a collateral-repay close
	// some is swapped to clear the debt, which only a quote says how much (null
	// while it loads, and when it failed or the position can't be closed this
	// way); otherwise the full deposit is returned.
	readonly collateralToReceive = $derived.by((): bigint | null => {
		if (!this.repayFromCollateral) return this.trove?.deposit ?? null;
		return this.#closeQuote === null ? null : this.#closeQuote.minCollateral;
	});
	readonly collateralToReceiveValue = $derived(
		this.collateralToReceive !== null && this.collateralPrice !== null
			? toFloat(this.collateralToReceive) * this.collateralPrice
			: null
	);

	// Read while the close is paid from the wallet: nothing checks against it
	// while it is paid from the collateral
	get boldBalance(): bigint | null {
		return wallet.boldBalance;
	}
	/** Whether the loan's branch has shut down, where no more interest is charged */
	readonly shutDown = $derived(shutdown.isBranchShutdown(this.loan.branchId));
	readonly boldNeeded = $derived(
		this.#latestDebt !== null ? closeBoldNeeded(this.#latestDebt.entireDebt, this.shutDown) : null
	);
	readonly boldShort = $derived(
		!this.repayFromCollateral &&
			this.boldNeeded !== null &&
			wallet.boldBalance !== null &&
			wallet.boldBalance < this.boldNeeded
	);

	// The 0.0375 ETH gas deposit paid at opening comes back with the
	// collateral. Closing with BOLD on an LST branch goes through
	// BorrowerOperations, which returns it as WETH; the collateral-repay
	// zapper unwraps it to ETH. The ETH branch's route depends on the trove,
	// so it isn't named there.
	readonly gasDepositNote = $derived(
		isWethBranch(this.loan.branchId)
			? `plus the ${GAS_DEPOSIT_ETH} ETH gas deposit`
			: `plus the ${GAS_DEPOSIT_ETH} ETH gas deposit, returned as ${this.repayFromCollateral ? 'ETH' : 'WETH'}`
	);

	// What the review before the wallet says is returned beside the collateral
	readonly #gasDepositReview = $derived(
		isWethBranch(this.loan.branchId)
			? `${GAS_DEPOSIT_ETH} ETH`
			: `${GAS_DEPOSIT_ETH} ETH, returned as ${this.repayFromCollateral ? 'ETH' : 'WETH'}`
	);

	// closeTrove requires the branch to stay at CCR or above once the loan's
	// collateral and debt leave it, unless the branch is shut down (:722). In
	// Safety Mode that refuses closing any loan whose ratio is above the
	// branch's. Closing from collateral ends in the same closeTrove.
	readonly ccrBlock = $derived(
		this.#latestDebt === null
			? null
			: ccrRestrictionFor(
					'close',
					this.loan.branchId,
					{ collDecrease: this.#latestDebt.entireColl, debtDecrease: this.#latestDebt.entireDebt },
					{ shutDown: this.shutDown }
				)
	);

	/**
	 * Whether the close may be started: confirmed, nothing in the way, and the
	 * quote it needs is in, judged against the oracle and accepted where it
	 * has to be
	 */
	readonly canClose = $derived(
		this.confirmed &&
			this.hasTrove &&
			!this.boldShort &&
			this.ccrBlock === null &&
			!(
				this.repayFromCollateral &&
				(this.quoteState !== 'idle' || this.#closeQuote === null || !this.swap.allowsSubmit)
			)
	);

	/** Pay with the collateral instead of the wallet's BOLD, or the reverse */
	setRepayFromCollateral(value: boolean) {
		this.#repayOverride = value;
	}

	/**
	 * The request and the summary to confirm, built from the chain as it is
	 * now, not as the page read it: interest, a redemption or a redistribution
	 * since then change the debt and the collateral, and the buffers on the
	 * swap (0.05%) and on the wallet (0.1%) don't cover days of interest. Null
	 * when the close can't be started; `closeError` then says why.
	 */
	async prepare(
		account: Address
	): Promise<
		| { kind: 'collateral'; request: CloseLeverageRequest; review: TxReviewItem[] }
		| { kind: 'wallet'; request: CloseTroveRequest; review: TxReviewItem[] }
		| null
	> {
		const branchId = this.loan.branchId;
		const troveId = this.loan.troveId;
		const symbol = this.loan.collateralSymbol;

		this.closeError = '';
		// One read, which the page's figures then show too
		const latest = await this.#latestTrove.freshValue();

		if (this.repayFromCollateral) {
			// Quoted again as it is submitted, from the debt just read, so the
			// flash loan is sized for the pool's price now; the page shows it too
			const requote = await this.#quote.freshValue();
			if (requote === 'unviable') {
				this.closeError =
					'This loan cannot be closed from its collateral: at the exchange’s price now, repaying the debt would take more collateral than the loan holds. Repay with BOLD from your wallet instead.';
				return null;
			}
			const { flashLoanAmount, boldAmount } = requote;
			// The quote that is sent is judged as the one on screen was, by the
			// acceptance already given: a pool that has moved since asks again
			const sale = this.#saleOf(requote);
			const judged = sale.price === null ? null : judgeSwap({ ...sale, price: sale.price });
			if (judged === null) {
				this.closeError =
					'The collateral’s price could not be read, so the sale that repays the debt can’t be checked against it. Repay with BOLD from your wallet instead, or try again.';
				return null;
			}
			if (!this.swap.allows(judged)) {
				this.closeError =
					'The exchange now takes more collateral for the debt than the page showed. The figures above are the new ones: accept what the swap gives up to go on, or repay with BOLD from your wallet instead.';
				return null;
			}
			return {
				kind: 'collateral',
				request: {
					recipeId: 'closeLeverage',
					account,
					branchId,
					troveId,
					flashLoanAmount,
					boldAmount,
					minCollateralAmount: latest.entireColl - flashLoanAmount
				},
				// A close can't be undone: what leaves and what comes back, once more
				review: [
					{ label: 'Debt repaid', value: `${amountOf(latest.entireDebt, 2)} BOLD` },
					{
						label: 'Collateral sold to repay it',
						value: `${amountOf(flashLoanAmount, 4)} ${symbol}`
					},
					judged.level === 'unknown'
						? {
								label: 'Sold at (at least)',
								value: `${amountOf(swapRate(sale), 2)} BOLD for each ${symbol}`
							}
						: { label: 'Swap vs oracle price', value: swapInWords(judged.loss) },
					{
						label: 'Collateral returned (at least)',
						value: `${amountOf(latest.entireColl - flashLoanAmount, 4)} ${symbol}`
					},
					{ label: 'Gas deposit returned', value: this.#gasDepositReview }
				]
			};
		}

		// The close burns the whole debt from the wallet. On the ETH branch
		// the approval is mined first, so a wallet that has fallen short
		// since the page read it would pay for the approval and then revert.
		const balance = await wallet.freshBoldBalance();
		if (balance < closeBoldNeeded(latest.entireDebt, this.shutDown)) {
			const interest = this.shutDown
				? ''
				: ', plus 0.1% for the interest until the transaction lands';
			this.closeError = `Your wallet no longer holds enough BOLD to close this loan: it needs the debt as it is now${interest}. The figures above are up to date. Top up, or repay from collateral.`;
			return null;
		}
		return {
			kind: 'wallet',
			request: { recipeId: 'closeTrove', account, branchId, troveId },
			review: [
				{
					label: 'Debt repaid',
					value: `${amountOf(latest.entireDebt, 2)} BOLD, from your wallet`
				},
				{ label: 'Collateral returned', value: `${amountOf(latest.entireColl, 4)} ${symbol}` },
				{ label: 'Gas deposit returned', value: this.#gasDepositReview }
			]
		};
	}
}

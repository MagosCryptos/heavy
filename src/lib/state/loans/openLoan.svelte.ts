// The parts of the borrow and multiply forms that open a loan the same way:
// the collateral typed in and what the wallet allows of it, and the interest
// rate chosen, typed or delegated. The two pages kept their own copies, and
// changed them together (17 commits touched both at once). Create these while
// a form initialises.

import { wallet } from '#lib/state/index.js';
import { isWethBranch } from '#lib/internals/web3/env.js';
import {
	parseDecimal,
	parseRatePercent,
	toFloat,
	isInvalidNumber,
	INVALID_NUMBER_MESSAGE
} from '#lib/utils/decimal.js';
import { depositError, lacksGasDeposit, maxDepositInput } from '../account/balanceChecks.js';
import { PickedDelegate } from './pickedDelegate.svelte.js';
import { isValidInterestRate } from './positionChecks.js';
import type { BranchId, Delegate } from '#lib/types/index.js';

/** The collateral typed into an open form, and what the wallet allows of it */
export class CollateralDeposit {
	/** What the user typed */
	amount = $state('');
	/** That, parsed exactly; null when it isn't a number */
	readonly wei = $derived(parseDecimal(this.amount));
	/** For display maths only: 0 when it isn't a number */
	readonly number = $derived(this.wei === null ? 0 : toFloat(this.wei));
	/**
	 * The wallet's balance of the collateral: native ETH on the ETH branch
	 * (opened through the raw-ETH zapper), the branch's token otherwise. Null
	 * until it is known.
	 */
	readonly balance: bigint | null;
	/** What Max fills in; empty, which hides Max, until the balance is known */
	readonly max: string;
	/** Why this deposit can't be spent, or '' */
	readonly error: string;
	/** An LST open sends the gas deposit as ETH, which the wallet may not hold */
	readonly lacksGasDeposit: boolean;

	constructor(inputs: {
		branchId: () => BranchId;
		/** What the errors call the collateral */
		symbol: () => string;
	}) {
		// Native ETH in and out, through the WETH zapper
		const nativeEth = $derived(isWethBranch(inputs.branchId()));

		this.balance = $derived(wallet.collateralBalance(inputs.branchId()));
		this.max = $derived(maxDepositInput(this.balance, nativeEth));
		this.error = $derived(
			depositError({
				text: this.amount,
				amount: this.wei,
				balance: this.balance,
				nativeEth,
				symbol: inputs.symbol()
			})
		);
		this.lacksGasDeposit = $derived(lacksGasDeposit(nativeEth, wallet.ethBalance));
	}

	/** After the open succeeded: the amount stayed in the form, one click from a second open */
	reset() {
		this.amount = '';
	}
}

/**
 * The interest rate of an open form: typed in percent, or the picked
 * delegate's. The two are kept apart, and every figure of the rate is read
 * from here (`fraction`): the form once showed the typed text as the
 * delegate's rate, and the loan opened at another.
 */
export class RateChoice {
	/** The typed rate, in percent; a delegate's is never written here */
	text = $state('5.5');
	mode = $state<'manual' | 'delegate'>('manual');
	readonly #picked: PickedDelegate;
	/** The typed rate parsed exactly, to the 1e18 fraction; null when it isn't a number */
	readonly #typed = $derived(parseRatePercent(this.text));
	/**
	 * The rate the loan would open at, as a 1e18 fraction: the one typed, or
	 * the picked delegate's own when delegating. Null when what is typed isn't
	 * a number, and until a delegate is picked
	 */
	readonly fraction = $derived.by(() =>
		this.mode === 'delegate' ? (this.delegate?.interestRate ?? null) : this.#typed
	);
	/** Delegating needs a delegate picked; a typed rate must be one the protocol accepts */
	readonly isValid = $derived.by(() =>
		this.mode === 'delegate'
			? this.delegate !== null
			: this.#typed !== null && isValidInterestRate(toFloat(this.#typed, 16))
	);
	/** The batch the trove joins, when delegating to one */
	readonly batchManager = $derived.by(() =>
		this.mode === 'delegate' ? (this.delegate?.address ?? null) : null
	);
	/** The field's own complaint; a delegate's rate is not typed */
	readonly error = $derived(
		this.mode === 'manual' && isInvalidNumber(this.text, 16) ? INVALID_NUMBER_MESSAGE : ''
	);

	constructor(branchId: () => BranchId) {
		this.#picked = new PickedDelegate(branchId);
	}

	/** The delegate picked, with its figures as last read; it stays picked while the rate is typed */
	get delegate(): Delegate | null {
		return this.#picked.current;
	}

	pickDelegate(delegate: Delegate) {
		this.#picked.pick(delegate);
	}
}

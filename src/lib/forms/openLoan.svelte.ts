// The parts of the borrow and multiply forms that open a loan the same way:
// the collateral typed in and what the wallet allows of it, and the interest
// rate chosen, typed or delegated. The two pages kept their own copies, and
// changed them together (17 commits touched both at once). Create these while
// a form initialises, as an AsyncValue is, since one of them holds one.

import { wallet } from '#lib/stores/index.js';
import { readCollateralBalance } from '#lib/web3/index.js';
import { isWethBranch } from '#lib/web3/env.js';
import { AsyncValue } from '#lib/utils/asyncValue.svelte.js';
import {
	parseDecimal,
	parseRatePercent,
	toFloat,
	isInvalidNumber,
	INVALID_NUMBER_MESSAGE
} from '#lib/utils/decimal.js';
import { depositError, lacksGasDeposit, maxDepositInput } from '#lib/validation/balance.js';
import { isValidInterestRate } from '#lib/validation/position.js';
import type { Address, BranchId } from '#lib/types/index.js';

export interface CollateralDepositInputs {
	branchId: () => BranchId;
	/** What the errors call the collateral */
	symbol: () => string;
}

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
	readonly balance: AsyncValue<bigint>;
	/** What Max fills in; empty, which hides Max, until the balance is known */
	readonly max: string;
	/** Why this deposit can't be spent, or '' */
	readonly error: string;
	/** An LST open sends the gas deposit as ETH, which the wallet may not hold */
	readonly lacksGasDeposit: boolean;

	constructor(inputs: CollateralDepositInputs) {
		// Native ETH in and out, through the WETH zapper
		const nativeEth = $derived(isWethBranch(inputs.branchId()));

		this.balance = new AsyncValue(
			() => {
				const account = wallet.address;
				const branchId = inputs.branchId();
				return account ? () => readCollateralBalance(branchId, account) : null;
			},
			{ label: 'fetch collateral balance', invalidatedBy: 'balances' }
		);
		this.max = $derived(maxDepositInput(this.balance.current, nativeEth));
		this.error = $derived(
			depositError({
				text: this.amount,
				amount: this.wei,
				balance: this.balance.current,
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

/** The interest rate of an open form: typed in percent, or the batch manager's */
export class RateChoice {
	/** The typed rate, in percent */
	text = $state('5.5');
	mode = $state<'manual' | 'delegate'>('manual');
	delegate = $state<Address | null>(null);
	/** The typed rate parsed exactly, to the 1e18 fraction; null when it isn't a number */
	readonly fraction = $derived(parseRatePercent(this.text));
	readonly percent = $derived(this.fraction === null ? null : toFloat(this.fraction, 16));
	/** Delegating needs a delegate picked; a typed rate must be one the protocol accepts */
	readonly isValid = $derived(
		this.mode === 'delegate'
			? this.delegate !== null
			: this.percent !== null && isValidInterestRate(this.percent)
	);
	/** The batch the trove joins, when delegating to one */
	readonly batchManager = $derived(this.mode === 'delegate' ? this.delegate : null);
	/** The field's own complaint; a delegate's rate is not typed */
	readonly error = $derived(
		this.mode === 'manual' && isInvalidNumber(this.text, 16) ? INVALID_NUMBER_MESSAGE : ''
	);
}

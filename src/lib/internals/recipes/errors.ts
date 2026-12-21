// Decoding and describing transaction failures

import {
	BaseError,
	ContractFunctionExecutionError,
	ContractFunctionRevertedError,
	UserRejectedRequestError,
	type Abi
} from 'viem';
import { Web3TransactionError } from '#lib/web3state/index.js';
import { BorrowerOperations } from '#lib/internals/abi/BorrowerOperations.js';
import { TroveManager } from '#lib/internals/abi/TroveManager.js';
import { Governance } from '#lib/internals/abi/Governance.js';
import { BribeInitiative } from '#lib/internals/abi/BribeInitiative.js';

type AbiError = Extract<Abi[number], { type: 'error' }>;

function errorsOf(abi: readonly { type: string }[]): AbiError[] {
	return abi.filter((item): item is AbiError => item.type === 'error');
}

/**
 * Every custom error a protocol write can revert with. A zapper's own ABI
 * lists only its four errors, but BorrowerOperations and TroveManager errors
 * bubble up through it unchanged; viem can only name a revert whose error is
 * in the ABI it decodes with: the web3state layer adds these to the ABI of each
 * call it simulates (`FLOW_SETTINGS`).
 */
export const PROTOCOL_ERRORS: readonly AbiError[] = [
	...errorsOf(BorrowerOperations),
	...errorsOf(TroveManager),
	...errorsOf(Governance),
	...errorsOf(BribeInitiative)
];

const TOO_LITTLE_REDEEMED =
	'The redemption would return less collateral than the minimum set for it. Prices or fees moved.';

// What each named revert means for the user
const CUSTOM_ERROR_MESSAGES: Record<string, string> = {
	TroveExists: 'A loan with this ID already exists for your account.',
	ICRBelowMCR: 'This would put the loan below the minimum collateral ratio.',
	ICRBelowMCRPlusBCR:
		'Loans in a batch need a collateral ratio 10 percentage points above the minimum.',
	// Of the ratio the change would leave, whatever it is before it
	TCRBelowCCR:
		"This would leave the branch under its critical collateral ratio, which the protocol doesn't allow.",
	DebtBelowMin: 'Debt cannot go below 2,000 BOLD.',
	IsShutDown: 'This branch has been shut down.',
	InterestRateTooLow: 'The interest rate is below the 0.5% minimum.',
	InterestRateTooHigh: 'The interest rate is above the 250% maximum.',
	InterestNotInRange: "The interest rate is outside the batch manager's allowed range.",
	UpfrontFeeTooHigh: 'The upfront fee rose above the limit set for this transaction. Try again.',
	NotEnoughBoldBalance: 'Not enough BOLD in the wallet.',
	CollWithdrawalTooHigh: 'That is more collateral than the loan holds.',
	RepaymentNotMatchingCollWithdrawal:
		'The branch is below its critical collateral ratio, so withdrawing collateral needs a repayment worth at least as much.',
	TroveNotActive: 'This loan is not active.',
	TroveNotOpen: 'This loan is not open.',
	TroveInBatch: 'This loan is in a batch. Leave the batch first.',
	TroveNotInBatch: 'This loan is not in a batch.',
	InvalidInterestBatchManager: 'That batch manager is not registered.',
	BatchInterestRateChangePeriodNotPassed:
		"The batch manager's rate cooldown has not passed yet. Try again later.",
	NotBorrower: 'Only the loan owner can do this.',
	NotOwnerNorAddManager: 'Only the loan owner or its add manager can do this.',
	NotOwnerNorRemoveManager: 'Only the loan owner or its remove manager can do this.',
	NotOwnerNorInterestManager: 'Only the loan owner or its interest manager can do this.',
	NewOracleFailureDetected:
		'A price oracle failed during this transaction, so the branch is shutting down.',
	// The app sends no empty change: a repayment is cut to what may be repaid,
	// which is none of a debt at the minimum
	ZeroAdjustment: "This would change nothing: a repayment can't take the debt below 2,000 BOLD.",
	OnlyOneTroveLeft:
		"This is the branch's last loan, which can't be closed while the branch is running.",
	BatchSharesRatioTooHigh:
		"The delegate's batch can take on no more debt. Choose another delegate, or set the rate yourself.",
	BatchManagerNotNew: 'The loan is already with that batch manager.',
	InterestRateNotNew: 'The new rate is the same as the current one.',
	TroveWithZeroDebt: 'This loan has no debt.',
	DelegateInterestRateChangePeriodNotPassed:
		"This loan's interest manager changed its rate too recently. Try again once its cooldown has passed.",
	MinCollNotReached: TOO_LITTLE_REDEEMED,
	// The sBOLD vault's
	EnforcedPause:
		'The sBOLD vault is paused. It takes no deposits or redemptions until it is resumed.',
	CollOverLimit:
		'The sBOLD vault holds more collateral from liquidations than its limit. It takes no deposits or redemptions until that is swapped for BOLD.',
	ERC4626ExceededMaxRedeem: 'The sBOLD vault redeems less than this right now.'
};

const NOT_ENOUGH_COLLATERAL_LEFT =
	'After repaying from collateral, the loan would keep less collateral than the minimum set for this transaction. The loan has changed since it was quoted.';

// The step can only fail the same way again: what approves is the step before it
const APPROVAL_TOO_LOW =
	'The token approval is lower than this transaction needs. Close this and start again, and approve the full amount.';

// Revert strings (require messages) worth rewording. The flow adds what to do
// after a step built from a quote (`termsMoved`), so those don't
const REVERT_REASON_MESSAGES: Record<string, string> = {
	// Every token the app moves says so as OpenZeppelin 4 does (WETH, which it
	// never pulls from a wallet, says nothing)
	'ERC20: transfer amount exceeds balance': 'Not enough tokens in the wallet.',
	'ERC20: insufficient allowance': APPROVAL_TOO_LOW,
	'ERC20: transfer amount exceeds allowance': APPROVAL_TOO_LOW,
	// The loan's NFT, which burns with the loan
	'ERC721: invalid token ID':
		'This loan no longer exists. It was closed or liquidated since the page read it.',
	'CR: Fee exceeded provided maximum':
		'The redemption fee rose above the limit set for this transaction.',
	'Insufficient collateral redeemed': TOO_LITTLE_REDEEMED,
	'BZ: Zapper is not receiver for this trove':
		"This loan wasn't opened through the app's ETH zapper, so the zapper can't pay out from it.",
	'Governance: voting nothing': 'A vote must give some LQTY to every initiative it lists.',
	// A zapper close checks what the loan keeps after the part sold to repay
	// it (entireColl - flashLoanAmount against the minimum), not the swap's
	// output: the swap's minimum is enforced by the router, and the zappers'
	// "Not enough BOLD obtained to repay" requires are commented out
	'WZ: Not enough collateral received': NOT_ENOUGH_COLLATERAL_LEFT,
	'GCZ: Not enough collateral received': NOT_ENOUGH_COLLATERAL_LEFT,
	// Balancer's vault, asked to flash-loan more of a token than it holds
	// (checked live: one wei over its balance)
	'BAL#528':
		'Balancer, which lends the collateral, holds less of it than this flash loan asks for.',
	// The router's own revert, when a swap returns less than the zapper asked for
	'Too little received':
		'The swap would return less than the minimum set for this transaction. The price moved since it was quoted.'
};

// Revert strings that mean something else on one call, by function name
const CALL_REVERT_MESSAGES: Record<string, Record<string, string>> = {
	// The user proxy ignores a permit LQTY rejects (a wrong signer, spender,
	// nonce or deadline), and the stake then fails on the allowance
	depositLQTYViaPermit: {
		'ERC20: transfer amount exceeds allowance': "The permit signature wasn't accepted."
	}
};

function isUserRejection(error: unknown): boolean {
	if (error instanceof UserRejectedRequestError) return true;
	const code = (error as { code?: unknown }).code;
	if (code === 4001 || code === 5000) return true;
	const details = (error as { details?: unknown }).details;
	return typeof details === 'string' && /user (rejected|denied)/i.test(details);
}

// What the web3state layer finds of a transaction, said to the user
const TRANSACTION_MESSAGES: Record<Web3TransactionError['reason'], string> = {
	reverted: 'Transaction reverted on-chain',
	cancelled: 'Transaction was cancelled from your wallet.',
	replaced: 'Transaction was replaced by a different one from your wallet.',
	unanswered: 'Transaction hash unavailable',
	readsBehind:
		"Your connection to the chain hasn't caught up with the block your last step was mined in. Retry in a moment.",
	unconfirmed:
		'Your transaction was sent, but the connection to the chain failed before it was seen mined. Retry looks for it again and sends nothing.'
};

/**
 * One readable sentence for a failed transaction or preparation. viem errors
 * carry the calldata, the contract call and a docs link in `message`, which
 * runs to well over a thousand characters; this never returns that.
 */
export function describeTxError(error: unknown): string {
	if (error instanceof Web3TransactionError) return TRANSACTION_MESSAGES[error.reason];
	if (error instanceof BaseError) {
		if (error.walk(isUserRejection)) return 'Rejected in your wallet.';

		const revert = error.walk((e) => e instanceof ContractFunctionRevertedError);
		if (revert instanceof ContractFunctionRevertedError) {
			const name = revert.data?.errorName;
			if (name && name !== 'Error' && CUSTOM_ERROR_MESSAGES[name]) {
				return CUSTOM_ERROR_MESSAGES[name];
			}
			if (revert.reason) {
				const call = error.walk((e) => e instanceof ContractFunctionExecutionError);
				const callMessage =
					call instanceof ContractFunctionExecutionError
						? CALL_REVERT_MESSAGES[call.functionName]?.[revert.reason]
						: undefined;
				return (
					callMessage ??
					REVERT_REASON_MESSAGES[revert.reason] ??
					`The transaction would fail: ${revert.reason}.`
				);
			}
			if (name && name !== 'Error') return `The transaction would fail (${name}).`;
			return 'The transaction would fail on-chain.';
		}

		return error.shortMessage;
	}
	if (error instanceof Error && error.message) return error.message;
	return 'Transaction failed.';
}

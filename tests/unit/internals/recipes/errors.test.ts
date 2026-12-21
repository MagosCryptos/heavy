import { describe, it, expect } from 'vitest';
import {
	ContractFunctionExecutionError,
	ContractFunctionRevertedError,
	UserRejectedRequestError,
	decodeErrorResult,
	encodeErrorResult,
	parseAbi,
	type Abi
} from 'viem';
import { Web3TransactionError } from '#lib/web3state/index.js';
import { describeTxError, PROTOCOL_ERRORS } from '#lib/internals/recipes/errors.js';
import { LeverageWETHZapper } from '#lib/internals/abi/LeverageWETHZapper.js';
import { SBoldAbi } from '#lib/internals/abi/SBold.js';
import { Governance } from '#lib/internals/abi/Governance.js';

const ZAPPER = '0xdccbd7a365aee086aa3b4ede8afe895b20770ae3' as const;
const ACCOUNT = '0x1234567890123456789012345678901234567890' as const;
// TroveExists() selector
const TROVE_EXISTS = '0xed58d81a' as const;

// What wagmi's simulate/write throws: the call details wrapping a cause
function executionError(cause: Error, abi: Abi = LeverageWETHZapper as Abi) {
	return new ContractFunctionExecutionError(cause as never, {
		abi,
		args: [{ owner: ACCOUNT, ownerIndex: 0n, collAmount: 0n, boldAmount: 2000n * 10n ** 18n }],
		contractAddress: ZAPPER,
		functionName: 'openTroveWithRawETH',
		sender: ACCOUNT
	});
}

function revert(data: `0x${string}`, abi: Abi) {
	return executionError(
		new ContractFunctionRevertedError({ abi, data, functionName: 'openTroveWithRawETH' }),
		abi
	);
}

// A `require` that refused with a message, as the node hands it back
function revertString(message: string) {
	const abi: Abi = [
		{ type: 'error', name: 'Error', inputs: [{ name: 'message', type: 'string' }] }
	];
	return revert(encodeErrorResult({ abi, errorName: 'Error', args: [message] }), ZAPPER_ABI);
}

// As the web3state layer simulates a call: its own ABI with the protocol's errors
const ZAPPER_ABI: Abi = [...(LeverageWETHZapper as Abi), ...PROTOCOL_ERRORS];

describe('PROTOCOL_ERRORS', () => {
	it('lets a zapper ABI name a BorrowerOperations revert', () => {
		// The zapper ABI alone declares only its own four errors
		expect(() => decodeErrorResult({ abi: LeverageWETHZapper, data: TROVE_EXISTS })).toThrow();

		const decoded = decodeErrorResult({ abi: ZAPPER_ABI, data: TROVE_EXISTS });
		expect(decoded.errorName).toBe('TroveExists');
	});
});

describe('describeTxError', () => {
	it('reduces a wallet rejection to one short sentence', () => {
		const error = executionError(
			new UserRejectedRequestError(new Error('User rejected the request.'))
		);
		// The raw message carries the request, the call and the docs link
		expect(error.message.length).toBeGreaterThan(500);

		expect(describeTxError(error)).toBe('Rejected in your wallet.');
	});

	it('names a custom-error revert that bubbled up through the zapper', () => {
		const error = revert(TROVE_EXISTS, ZAPPER_ABI);

		expect(describeTxError(error)).toBe('A loan with this ID already exists for your account.');
	});

	// It used to say "That repays more than the loan owes", which is the
	// opposite: the repayment is too small for the collateral taken out
	it('explains the below-critical-ratio rule behind a repayment that is too small', () => {
		const data = encodeErrorResult({
			abi: ZAPPER_ABI,
			errorName: 'RepaymentNotMatchingCollWithdrawal'
		});

		expect(describeTxError(revert(data, ZAPPER_ABI))).toBe(
			'The branch is below its critical collateral ratio, so withdrawing collateral needs a repayment worth at least as much.'
		);
	});

	// The tokens and the loans' NFT refuse with OpenZeppelin 4's strings (asked
	// of the deployed ones, 2026-12-21). The app had the first two under
	// OpenZeppelin 5's errors, which none of them raises, and showed the strings
	it.each([
		['ERC20: transfer amount exceeds balance', 'Not enough tokens in the wallet.'],
		// BOLD's, and the collaterals' and LQTY's
		...['ERC20: insufficient allowance', 'ERC20: transfer amount exceeds allowance'].map(
			(string) => [
				string,
				'The token approval is lower than this transaction needs. Close this and start again, and approve the full amount.'
			]
		),
		[
			'ERC721: invalid token ID',
			'This loan no longer exists. It was closed or liquidated since the page read it.'
		],
		['Governance: voting nothing', 'A vote must give some LQTY to every initiative it lists.'],
		[
			'CR: Fee exceeded provided maximum',
			'The redemption fee rose above the limit set for this transaction.'
		],
		[
			'Insufficient collateral redeemed',
			'The redemption would return less collateral than the minimum set for it. Prices or fees moved.'
		]
	] as [string, string][])('rewords "%s"', (string, message) => {
		expect(describeTxError(revertString(string))).toBe(message);
	});

	// The user proxy ignores a permit LQTY rejected, so the stake fails on
	// the allowance the permit was to set
	it('says a permit was rejected when a permit stake fails on the allowance, and only then', () => {
		const data = encodeErrorResult({
			abi: [{ type: 'error', name: 'Error', inputs: [{ name: 'message', type: 'string' }] }],
			errorName: 'Error',
			args: ['ERC20: transfer amount exceeds allowance']
		});
		const call = (functionName: string) =>
			new ContractFunctionExecutionError(
				new ContractFunctionRevertedError({ abi: Governance as Abi, data, functionName }),
				{
					abi: Governance as Abi,
					args: [],
					contractAddress: ZAPPER,
					functionName,
					sender: ACCOUNT
				}
			);

		expect(describeTxError(call('depositLQTYViaPermit'))).toBe(
			"The permit signature wasn't accepted."
		);
		expect(describeTxError(call('depositLQTY'))).toContain('The token approval is lower');
	});

	// Each of these used to show as "would fail (Name)", but two: the branch's
	// ratio was said to be under its limit where the change would have put it
	// there, and a repayment of a debt at its minimum to be no change
	it.each([
		[
			'TCRBelowCCR',
			undefined,
			"This would leave the branch under its critical collateral ratio, which the protocol doesn't allow."
		],
		[
			'ZeroAdjustment',
			undefined,
			"This would change nothing: a repayment can't take the debt below 2,000 BOLD."
		],
		[
			'OnlyOneTroveLeft',
			undefined,
			"This is the branch's last loan, which can't be closed while the branch is running."
		],
		[
			'BatchSharesRatioTooHigh',
			undefined,
			"The delegate's batch can take on no more debt. Choose another delegate, or set the rate yourself."
		],
		['BatchManagerNotNew', undefined, 'The loan is already with that batch manager.'],
		['InterestRateNotNew', undefined, 'The new rate is the same as the current one.'],
		['TroveWithZeroDebt', undefined, 'This loan has no debt.'],
		[
			'DelegateInterestRateChangePeriodNotPassed',
			undefined,
			"This loan's interest manager changed its rate too recently. Try again once its cooldown has passed."
		],
		[
			'MinCollNotReached',
			[1n],
			'The redemption would return less collateral than the minimum set for it. Prices or fees moved.'
		]
	])('words the %s revert', (errorName, args, message) => {
		const data = encodeErrorResult({ abi: ZAPPER_ABI, errorName, args } as never);

		expect(describeTxError(revert(data, ZAPPER_ABI))).toBe(message);
	});

	// A zapper close checks the loan's collateral after the part sold to repay
	// it, not what the swap returned: the swap's minimum is enforced by the
	// router, and the two "Not enough BOLD obtained" requires are commented
	// out in the zappers. "Try again" repeated the same failure.
	// The sBOLD vault's own errors, as its source declares them (contracts/sBold.sol,
	// on OpenZeppelin 5). Each only "would fail on-chain"
	it.each([
		['EnforcedPause', undefined, 'is paused'],
		['CollOverLimit', undefined, 'more collateral from liquidations than its limit'],
		['ERC4626ExceededMaxRedeem', [ACCOUNT, 1n, 0n], 'redeems less than this right now']
	] as const)('says why the sBOLD vault refuses with %s', (errorName, args, reason) => {
		const declared: Abi = parseAbi([
			'error EnforcedPause()',
			'error CollOverLimit()',
			'error ERC4626ExceededMaxRedeem(address owner, uint256 shares, uint256 max)'
		]);
		const data = encodeErrorResult({ abi: declared, errorName, args });

		expect(describeTxError(revert(data, [...SBoldAbi, ...PROTOCOL_ERRORS]))).toContain(reason);
	});

	it.each(['WZ', 'GCZ'])('says what %s: Not enough collateral received means', (prefix) => {
		expect(describeTxError(revertString(`${prefix}: Not enough collateral received`))).toBe(
			'After repaying from collateral, the loan would keep less collateral than the minimum set for this transaction. The loan has changed since it was quoted.'
		);
	});

	// The router's own revert string, when a swap returns less than the zapper
	// asked for
	it('says a swap fell short of its minimum', () => {
		expect(describeTxError(revertString('Too little received'))).toBe(
			'The swap would return less than the minimum set for this transaction. The price moved since it was quoted.'
		);
	});

	// Balancer's vault, asked to flash-loan more of the collateral than it holds
	it('says Balancer can’t lend that much', () => {
		expect(describeTxError(revertString('BAL#528'))).toBe(
			'Balancer, which lends the collateral, holds less of it than this flash loan asks for.'
		);
	});

	it('quotes an unknown revert string', () => {
		expect(describeTxError(revertString('WZ: Wrong coll branch'))).toBe(
			'The transaction would fail: WZ: Wrong coll branch.'
		);
	});

	it('names a decoded error it has no wording for', () => {
		const data = encodeErrorResult({ abi: ZAPPER_ABI, errorName: 'BatchSharesRatioTooLow' });

		expect(describeTxError(revert(data, ZAPPER_ABI))).toBe(
			'The transaction would fail (BatchSharesRatioTooLow).'
		);
	});

	// The web3state layer holds no sentence: it says the reason, and these are the words
	it.each([
		['reverted', 'Transaction reverted on-chain'],
		['cancelled', 'Transaction was cancelled from your wallet.'],
		['replaced', 'Transaction was replaced by a different one from your wallet.'],
		['unanswered', 'Transaction hash unavailable'],
		[
			'readsBehind',
			"Your connection to the chain hasn't caught up with the block your last step was mined in. Retry in a moment."
		]
	] as const)('says a transaction that was %s in the app’s words', (reason, message) => {
		expect(describeTxError(new Web3TransactionError(reason))).toBe(message);
	});

	it('passes a plain Error message through', () => {
		expect(describeTxError(new Error('No such loan'))).toBe('No such loan');
	});

	it('falls back for a non-Error', () => {
		expect(describeTxError('boom')).toBe('Transaction failed.');
	});
});

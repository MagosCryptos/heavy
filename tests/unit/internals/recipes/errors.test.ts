import { describe, it, expect } from 'vitest';
import {
	ContractFunctionExecutionError,
	ContractFunctionRevertedError,
	UserRejectedRequestError,
	decodeErrorResult,
	encodeErrorResult,
	type Abi
} from 'viem';
import { describeTxError, withProtocolErrors } from '#lib/internals/recipes/errors.js';
import { LeverageWETHZapper } from '#lib/internals/abi/LeverageWETHZapper.js';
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

describe('withProtocolErrors', () => {
	it('lets a zapper ABI name a BorrowerOperations revert', () => {
		// The zapper ABI alone declares only its own four errors
		expect(() => decodeErrorResult({ abi: LeverageWETHZapper, data: TROVE_EXISTS })).toThrow();

		const decoded = decodeErrorResult({
			abi: withProtocolErrors(LeverageWETHZapper),
			data: TROVE_EXISTS
		});
		expect(decoded.errorName).toBe('TroveExists');
	});

	it('does not duplicate errors the ABI already declares', () => {
		const merged = withProtocolErrors(LeverageWETHZapper);
		const names = merged.filter((item) => item.type === 'error').map((item) => item.name);
		expect(names.filter((name) => name === 'NotBorrower')).toHaveLength(1);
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
		const error = revert(TROVE_EXISTS, withProtocolErrors(LeverageWETHZapper));

		expect(describeTxError(error)).toBe('A loan with this ID already exists for your account.');
	});

	// It used to say "That repays more than the loan owes", which is the
	// opposite: the repayment is too small for the collateral taken out
	it('explains the below-critical-ratio rule behind a repayment that is too small', () => {
		const abi = withProtocolErrors(LeverageWETHZapper);
		const data = encodeErrorResult({ abi, errorName: 'RepaymentNotMatchingCollWithdrawal' });

		expect(describeTxError(revert(data, abi))).toBe(
			'The branch is below its critical collateral ratio, so withdrawing collateral needs a repayment worth at least as much.'
		);
	});

	it('rewords a known revert string', () => {
		const data = encodeErrorResult({
			abi: [{ type: 'error', name: 'Error', inputs: [{ name: 'message', type: 'string' }] }],
			errorName: 'Error',
			args: ['Governance: voting nothing']
		});
		const error = revert(data, Governance as Abi);

		expect(describeTxError(error)).toBe('A vote must give some LQTY to every initiative it lists.');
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
		expect(describeTxError(call('depositLQTY'))).toBe(
			'The transaction would fail: ERC20: transfer amount exceeds allowance'
		);
	});

	// Each of these used to show as "would fail (Name)"
	it.each([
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
			'The redemption would return less collateral than the minimum set for it. Prices or fees moved. Try again.'
		]
	])('words the %s revert', (errorName, args, message) => {
		const abi = withProtocolErrors(LeverageWETHZapper);
		const data = encodeErrorResult({ abi, errorName, args } as never);

		expect(describeTxError(revert(data, abi))).toBe(message);
	});

	// A zapper close checks the loan's collateral after the part sold to repay
	// it, not what the swap returned: the swap's minimum is enforced by the
	// router, and the two "Not enough BOLD obtained" requires are commented
	// out in the zappers. "Try again" repeated the same failure.
	it.each(['WZ', 'GCZ'])('says what %s: Not enough collateral received means', (prefix) => {
		const data = encodeErrorResult({
			abi: [{ type: 'error', name: 'Error', inputs: [{ name: 'message', type: 'string' }] }],
			errorName: 'Error',
			args: [`${prefix}: Not enough collateral received`]
		});

		expect(describeTxError(revert(data, LeverageWETHZapper as Abi))).toBe(
			'After repaying from collateral, the loan would keep less collateral than the minimum set for this transaction. The loan has changed since it was quoted. Start again.'
		);
	});

	// The router's own revert string, when a swap returns less than the zapper
	// asked for
	it('says a swap fell short of its minimum', () => {
		const data = encodeErrorResult({
			abi: [{ type: 'error', name: 'Error', inputs: [{ name: 'message', type: 'string' }] }],
			errorName: 'Error',
			args: ['Too little received']
		});

		expect(describeTxError(revert(data, LeverageWETHZapper as Abi))).toBe(
			'The swap would return less than the minimum set for this transaction. The price moved since it was quoted. Start again for a new quote.'
		);
	});

	// Balancer's vault, asked to flash-loan more of the collateral than it holds
	it('says Balancer can’t lend that much', () => {
		const data = encodeErrorResult({
			abi: [{ type: 'error', name: 'Error', inputs: [{ name: 'message', type: 'string' }] }],
			errorName: 'Error',
			args: ['BAL#528']
		});

		expect(describeTxError(revert(data, LeverageWETHZapper as Abi))).toBe(
			'Balancer, which lends the collateral, holds less of it than this flash loan asks for.'
		);
	});

	it('quotes an unknown revert string', () => {
		const data = encodeErrorResult({
			abi: [{ type: 'error', name: 'Error', inputs: [{ name: 'message', type: 'string' }] }],
			errorName: 'Error',
			args: ['WZ: Wrong coll branch']
		});

		expect(describeTxError(revert(data, LeverageWETHZapper as Abi))).toBe(
			'The transaction would fail: WZ: Wrong coll branch'
		);
	});

	it('names a decoded error it has no wording for', () => {
		const abi = withProtocolErrors(LeverageWETHZapper);
		const data = encodeErrorResult({ abi, errorName: 'BatchSharesRatioTooLow' });

		expect(describeTxError(revert(data, abi))).toBe(
			'The transaction would fail (BatchSharesRatioTooLow).'
		);
	});

	it('passes a plain Error message through', () => {
		expect(describeTxError(new Error('Transaction reverted on-chain'))).toBe(
			'Transaction reverted on-chain'
		);
	});

	it('falls back for a non-Error', () => {
		expect(describeTxError('boom')).toBe('Transaction failed.');
	});
});

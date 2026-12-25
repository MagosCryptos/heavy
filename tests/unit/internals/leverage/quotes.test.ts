import { describe, it, expect, beforeEach, vi } from 'vitest';
import {
	ContractFunctionExecutionError,
	ContractFunctionRevertedError,
	HttpRequestError
} from 'viem';

import { nodeFailure } from '../../../mocks/rpcFailures.js';

const COLL_TOKEN = '0x00000000000000000000000000000000000000c1';
const E18 = 10n ** 18n;

// The exchange's quotes. Balancer's vault, which the flash-loan check reads
// first, answers apart: `vaultHolds` of the collateral, each read recorded
const readContract = vi.fn();
const BALANCER_VAULT = '0xBA12222222228d8Ba445958a75a0704d566BF2C8';
let vaultHolds = 10n ** 30n;
const vaultReads: { address: string; args: unknown[] }[] = [];
vi.mock('viem/actions', async (importOriginal) => ({
	...(await importOriginal<typeof import('viem/actions')>()),
	getBlockNumber: async () => 1n,
	getBlock: async () => ({
		number: 1n,
		hash: '0x0000000000000000000000000000000000000000000000000000000000000001'
	}),
	readContract: async (
		config: unknown,
		call: { functionName: string; address: string; args: unknown[] }
	) => {
		if (call.functionName !== 'balanceOf') return readContract(config, call);
		vaultReads.push({ address: call.address, args: call.args });
		return vaultHolds;
	}
}));
vi.mock('#lib/internals/web3/index.js', () => ({
	wagmiConfig: {},
	getProtocolContract: () => ({ address: '0x00000000000000000000000000000000000000e1', abi: [] }),
	getBranchContract: () => ({ address: COLL_TOKEN, abi: [] })
}));

const {
	calculateLeverageParams,
	quoteLeverageChange,
	quoteSaleBack,
	assertQuoteStands,
	calculatePriceImpact,
	InsufficientLiquidityError
} = await import('#lib/internals/leverage/quotes.js');
const { FlashLoanTooLargeError } = await import('#lib/internals/leverage/flashLoans.js');
const { Web3TermsMovedError } = await import('#lib/web3state/index.js');

type Call = { functionName: string; args: [bigint, boolean, string] };

/** Answer each quote from `rate`: output per unit of input, both directions */
function quoteAt(rate: (amount: bigint, collToBold: boolean) => bigint) {
	readContract.mockImplementation(async (_config: unknown, { functionName, args }: Call) => {
		const [amount, collToBold] = args;
		if (functionName === 'quoteExactInput') return rate(amount, collToBold);
		// Exact output: the input that buys `amount`, at the inverse rate
		return (amount * amount) / rate(amount, collToBold);
	});
}

function calls(): Call[] {
	return readContract.mock.calls.map((c) => {
		const { functionName, args } = c[1] as Call;
		return { functionName, args };
	});
}

/** Within a millionth of a percent */
function expectClose(actual: bigint, expected: bigint) {
	const diff = actual > expected ? actual - expected : expected - actual;
	expect(diff <= expected / 10n ** 8n).toBe(true);
}

// A revert as viem reports it from readContract: ExchangeHelpersV2 on a size
// its pools can't fill ("Unexpected error", seen live on rETH)
function revert() {
	return new ContractFunctionExecutionError(
		new ContractFunctionRevertedError({
			abi: [],
			functionName: 'quoteExactOutput',
			message: 'Unexpected error'
		}),
		{ abi: [], functionName: 'quoteExactOutput', args: [] }
	);
}

describe('leverage quotes', () => {
	beforeEach(() => {
		readContract.mockReset();
		vaultHolds = 10n ** 30n;
		vaultReads.length = 0;
	});

	describe('calculateLeverageParams', () => {
		it('flash-loans exactly the leverage asked for, and borrows the quoted BOLD plus slippage', async () => {
			// 3,000 BOLD per unit of collateral
			quoteAt((amount, collToBold) => (collToBold ? amount * 3000n : amount / 3000n));

			const quote = await calculateLeverageParams(E18, 2.3, 1);

			// 2.3 * 1e18 is 2299999999999999744 in floating point
			expect(quote.flashLoanAmount).toBe(13n * 10n ** 17n);
			expect(quote.totalDeposit).toBe(23n * 10n ** 17n);
			expect(calls()[0]).toEqual({
				functionName: 'quoteExactOutput',
				args: [13n * 10n ** 17n, false, COLL_TOKEN]
			});
			// 1.3 collateral for 3,900 BOLD, padded up by the 0.05% slippage
			expectClose(quote.boldAmount, (3900n * E18 * 10005n) / 10000n);
		});

		it('reports a quote that reverts as not enough liquidity', async () => {
			readContract.mockRejectedValue(revert());

			const failure = calculateLeverageParams(50n * E18, 3, 2);

			await expect(failure).rejects.toBeInstanceOf(InsufficientLiquidityError);
			await expect(failure).rejects.toThrow('Not enough liquidity for this size.');
		});

		it('passes any other failure through unchanged', async () => {
			const down = new HttpRequestError({ url: 'https://rpc.example' });
			readContract.mockRejectedValue(down);

			await expect(calculateLeverageParams(E18, 2, 0)).rejects.toBe(down);
		});

		// viem words it as a revert of the quote, so the page told the user to
		// try a smaller size
		it('passes a node’s internal error through unchanged', async () => {
			const failure = await nodeFailure({ code: -32603, message: 'Internal error' });
			readContract.mockRejectedValue(failure);

			await expect(calculateLeverageParams(E18, 2, 0)).rejects.toBe(failure);
		});
	});

	describe('quoteLeverageChange', () => {
		beforeEach(() => {
			quoteAt((amount, collToBold) => (collToBold ? amount * 3000n : amount / 3000n));
		});

		it('levering up borrows enough BOLD to buy the collateral, plus slippage', async () => {
			const quote = await quoteLeverageChange('up', 2n * E18, 1);

			expect(calls()[0]).toEqual({
				functionName: 'quoteExactOutput',
				args: [2n * E18, false, COLL_TOKEN]
			});
			expectClose(quote.boldAmount, (6000n * E18 * 10005n) / 10000n);
		});

		it('levering down repays at least what selling the collateral returns, less slippage', async () => {
			const quote = await quoteLeverageChange('down', 2n * E18, 1);

			expect(calls()[0]).toEqual({
				functionName: 'quoteExactInput',
				args: [2n * E18, true, COLL_TOKEN]
			});
			expectClose(quote.boldAmount, (6000n * E18 * 9995n) / 10000n);
		});
	});

	// Balancer lends what its vault holds and no more (BAL#528 one wei over)
	describe('the flash loan', () => {
		beforeEach(() => {
			quoteAt((amount, collToBold) => (collToBold ? amount * 3000n : amount / 3000n));
		});

		it('asks the vault what it holds of the collateral, and quotes a loan of all of it', async () => {
			vaultHolds = 13n * 10n ** 17n;

			const quote = await calculateLeverageParams(E18, 2.3, 1);

			expect(quote.flashLoanAmount).toBe(vaultHolds);
			expect(vaultReads).toEqual([{ address: COLL_TOKEN, args: [BALANCER_VAULT] }]);
		});

		it('refuses one wei more than the vault holds, with what it holds, before quoting the swap', async () => {
			vaultHolds = 13n * 10n ** 17n - 1n;

			const failure = calculateLeverageParams(E18, 2.3, 1);

			await expect(failure).rejects.toBeInstanceOf(FlashLoanTooLargeError);
			await expect(failure).rejects.toMatchObject({ available: vaultHolds });
			expect(readContract).not.toHaveBeenCalled();
		});

		it.each(['up', 'down'] as const)(
			'refuses levering %s by more than the vault holds',
			async (direction) => {
				vaultHolds = 2n * E18 - 1n;

				await expect(quoteLeverageChange(direction, 2n * E18, 2)).rejects.toBeInstanceOf(
					FlashLoanTooLargeError
				);
				expect(readContract).not.toHaveBeenCalled();
			}
		);
	});

	// The way out of a leveraged position: what the pool pays for the
	// collateral, which a purchase near the oracle price says nothing of
	describe('quoteSaleBack', () => {
		it('asks what selling the collateral returns now', async () => {
			quoteAt((amount, collToBold) => (collToBold ? amount * 3000n : amount / 3000n));

			expect(await quoteSaleBack(2n * E18, 2)).toBe(6000n * E18);
			expect(calls()).toEqual([
				{ functionName: 'quoteExactInput', args: [2n * E18, true, COLL_TOKEN] }
			]);
		});

		it('is nothing where the exchange can’t fill the sale', async () => {
			readContract.mockRejectedValue(revert());

			expect(await quoteSaleBack(2n * E18, 2)).toBe(0n);
		});

		it('fails where the exchange could not be asked', async () => {
			const down = new HttpRequestError({ url: 'https://rpc.example' });
			readContract.mockRejectedValue(down);

			await expect(quoteSaleBack(2n * E18, 2)).rejects.toBe(down);
		});
	});

	// A quote allows 0.05%: every bit the price has moved in the loan's favour
	// since is added to that, for whoever orders the block to take
	describe('assertQuoteStands', () => {
		// 2 collateral at 3,000 BOLD, as quoted: the bound a purchase or a sale names
		const bought = { sells: false, collateral: 2n * E18, bold: 6003n * E18 };
		const sold = { sells: true, collateral: 2n * E18, bold: 5997n * E18 };
		const priceNow = (price: bigint) =>
			quoteAt((amount, collToBold) => (collToBold ? amount * price : amount / price));

		it('asks the exchange for the same swap again', async () => {
			priceNow(3000n);

			await assertQuoteStands(bought, 1);
			await assertQuoteStands(sold, 1);

			expect(calls()).toEqual([
				{ functionName: 'quoteExactOutput', args: [2n * E18, false, COLL_TOKEN] },
				{ functionName: 'quoteExactInput', args: [2n * E18, true, COLL_TOKEN] }
			]);
		});

		it('lets through a quote the price has moved a little on from, either way', async () => {
			priceNow(2987n); // 0.43% cheaper to buy
			await expect(assertQuoteStands(bought, 1)).resolves.toBeUndefined();
			priceNow(3013n); // 0.43% more for the sale
			await expect(assertQuoteStands(sold, 1)).resolves.toBeUndefined();

			// Against the loan the simulation of the send says so, and by how much
			// is no matter
			priceNow(3300n);
			await expect(assertQuoteStands(bought, 1)).resolves.toBeUndefined();
			priceNow(2700n);
			await expect(assertQuoteStands(sold, 1)).resolves.toBeUndefined();
		});

		it('refuses one the price has moved over 0.5% on from in the loan’s favour', async () => {
			priceNow(2985n);
			await expect(assertQuoteStands(bought, 1)).rejects.toBeInstanceOf(Web3TermsMovedError);
			priceNow(3015n);
			await expect(assertQuoteStands(sold, 1)).rejects.toThrow(
				'The exchange’s price has moved over 0.5% in your favour since this swap was quoted'
			);
		});

		it('leaves a swap the exchange can’t fill to the simulation, and fails where it could not be asked', async () => {
			readContract.mockRejectedValue(revert());
			await expect(assertQuoteStands(bought, 1)).resolves.toBeUndefined();

			const down = new HttpRequestError({ url: 'https://rpc.example' });
			readContract.mockRejectedValue(down);
			await expect(assertQuoteStands(sold, 1)).rejects.toBe(down);
		});
	});

	describe('calculatePriceImpact', () => {
		it('compares the rate for the whole amount with the rate for a small slice', async () => {
			// The whole amount gets 1% less per unit than a thousandth of it
			quoteAt((amount) => (amount >= 1000n * E18 ? (amount * 99n) / 100n : amount));

			expect(await calculatePriceImpact(1000n * E18, false, 1)).toBeCloseTo(0.01, 10);
		});

		// A pool with nothing left to pay quotes dust for the whole amount and
		// nothing for a thousandth of it: the impact is total, and it read as 0%
		it('has no figure when the pool quotes nothing for the small slice', async () => {
			quoteAt((amount) => (amount >= 1000n * E18 ? 108n : 0n));

			expect(await calculatePriceImpact(1000n * E18, true, 2)).toBeNull();
		});

		it('says the whole of it when only the full amount is quoted nothing', async () => {
			quoteAt((amount) => (amount >= 1000n * E18 ? 0n : amount));

			expect(await calculatePriceImpact(1000n * E18, true, 2)).toBe(1);
		});

		it('has no figure for an amount too small to take a thousandth of, and asks the pool nothing', async () => {
			quoteAt((amount) => amount);

			expect(await calculatePriceImpact(999n, false, 1)).toBeNull();
			expect(readContract).not.toHaveBeenCalled();
		});

		it('hands a lever down the figure it has, or none', async () => {
			quoteAt((amount, collToBold) => (collToBold ? (amount >= E18 ? 108n : 0n) : amount / 3000n));

			expect(await quoteLeverageChange('down', E18, 2)).toEqual({
				boldAmount: 107n,
				priceImpact: null
			});
		});
	});
});

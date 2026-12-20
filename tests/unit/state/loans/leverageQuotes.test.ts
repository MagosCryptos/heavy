import { describe, it, expect, vi, beforeEach } from 'vitest';

// Closing from collateral flash-loans the collateral that buys the debt back,
// from Balancer, which lends what its vault holds and no more
const quoteExactOutput = vi.hoisted(() => vi.fn());
const assertFlashLoanable = vi.hoisted(() => vi.fn());
vi.mock('#lib/internals/leverage/quotes.js', () => ({ quoteExactOutput }));
vi.mock('#lib/internals/leverage/flashLoans.js', () => ({ assertFlashLoanable }));

const { quoteCloseFromCollateral } = await import('#lib/state/loans/leverageQuotes.js');

const E18 = 10n ** 18n;

describe('quoteCloseFromCollateral', () => {
	beforeEach(() => {
		quoteExactOutput.mockReset();
		assertFlashLoanable.mockReset();
		quoteExactOutput.mockResolvedValue(3n * E18);
		assertFlashLoanable.mockResolvedValue(undefined);
	});

	it('flash-loans the collateral the debt costs, once Balancer can lend it', async () => {
		const quote = await quoteCloseFromCollateral(5000n * E18, 10n * E18, 2);

		expect(assertFlashLoanable).toHaveBeenCalledWith(2, 3n * E18);
		// The sale buys the debt plus 0.05%, which is what it is judged on
		expect(quote).toEqual({
			flashLoanAmount: 3n * E18,
			boldAmount: (5000n * E18 * 10_005n) / 10_000n,
			minCollateral: 7n * E18
		});
	});

	it('refuses a close Balancer can’t lend for', async () => {
		const refusal = new Error('Balancer holds less');
		assertFlashLoanable.mockRejectedValue(refusal);

		await expect(quoteCloseFromCollateral(5000n * E18, 10n * E18, 2)).rejects.toBe(refusal);
	});

	it('says a debt worth more than the collateral is unviable, without asking Balancer', async () => {
		quoteExactOutput.mockResolvedValue(10n * E18);

		expect(await quoteCloseFromCollateral(50_000n * E18, 10n * E18, 2)).toBe('unviable');
		expect(assertFlashLoanable).not.toHaveBeenCalled();
	});
});

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { flushSync } from 'svelte';
import { leaveModels, showModel } from '../../../mocks/show.svelte.js';
import { MatchedQuote } from '#lib/state/loans/matchedQuote.svelte.js';
import { InsufficientLiquidityError } from '#lib/internals/leverage/quotes.js';
import { FlashLoanTooLargeError } from '#lib/internals/leverage/flashLoans.js';
import { drop } from '#lib/web3state/invalidation.js';
import { BLOCK_TIME_MS, INPUT_DEBOUNCE_MS } from '#lib/utils/timing.js';

/**
 * The quote the multiply and loan leverage forms take as they change
 * (backlog N45): current only while the inputs it was taken for still match
 * the form, so nothing read after an await pairs one input's flash loan with
 * another's.
 */

function deferred<T>() {
	let resolve!: (value: T) => void;
	let reject!: (error: unknown) => void;
	const promise = new Promise<T>((res, rej) => {
		resolve = res;
		reject = rej;
	});
	return { promise, resolve, reject };
}

describe('MatchedQuote', () => {
	let errorSpy: ReturnType<typeof vi.spyOn>;

	// What the form says; the quote is for whatever it holds
	const form = $state({ amount: 1n, leverage: 2, wanted: true });
	const take = vi.fn<(inputs: { amount: bigint; leverage: number }) => Promise<{ bold: bigint }>>();

	beforeEach(() => {
		vi.useFakeTimers();
		errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
		form.amount = 1n;
		form.leverage = 2;
		form.wanted = true;
		take.mockReset();
		take.mockImplementation(async ({ amount }) => ({ bold: amount * 10_000n }));
	});

	afterEach(() => {
		errorSpy.mockRestore();
		vi.useRealTimers();
	});

	function create() {
		return showModel(
			() =>
				new MatchedQuote({
					inputs: () => ({ amount: form.amount, leverage: form.leverage }),
					wanted: () => form.wanted,
					take
				}),
			(quote) => quote.current
		);
	}

	const change = (changes: Partial<typeof form>) => {
		Object.assign(form, changes);
		flushSync();
	};

	it('takes the quote once the inputs have rested', async () => {
		const quote = create();
		expect(quote.loading).toBe(true);

		await vi.advanceTimersByTimeAsync(INPUT_DEBOUNCE_MS - 1);
		expect(take).not.toHaveBeenCalled();
		expect(quote.current).toBe(null);

		await vi.advanceTimersByTimeAsync(1);
		expect(take).toHaveBeenCalledWith({ amount: 1n, leverage: 2 });
		expect(quote.loading).toBe(false);
	});

	it('carries the inputs it was taken for', async () => {
		const quote = create();
		await vi.advanceTimersByTimeAsync(INPUT_DEBOUNCE_MS);

		expect(quote.current).toEqual({ bold: 10_000n, amount: 1n, leverage: 2 });
	});

	// The form changed under a quote already on screen
	it('is not current for inputs other than the ones it was taken for', async () => {
		const quote = create();
		await vi.advanceTimersByTimeAsync(INPUT_DEBOUNCE_MS);
		expect(quote.current).not.toBe(null);

		change({ leverage: 3 });
		expect(quote.current).toBe(null);
		await vi.advanceTimersByTimeAsync(INPUT_DEBOUNCE_MS);
		expect(quote.current).toEqual({ bold: 10_000n, amount: 1n, leverage: 3 });
	});

	// The quote is dropped when the form's effect next runs, a moment after
	// the change; what is read in between must not pair it with other inputs
	it('is not current in the moment after the form changed, before the quote is dropped', async () => {
		const quote = create();
		await vi.advanceTimersByTimeAsync(INPUT_DEBOUNCE_MS);
		expect(quote.current).not.toBe(null);

		form.leverage = 3;
		expect(quote.current).toBe(null);
		form.leverage = 2;
		form.amount = 2n;
		expect(quote.current).toBe(null);
	});

	it('looks at every input', async () => {
		const quote = create();
		await vi.advanceTimersByTimeAsync(INPUT_DEBOUNCE_MS);

		change({ amount: 2n });
		expect(quote.current).toBe(null);
	});

	// The first quote is slow, the form moves on, and the first arrives last
	it('never shows a quote that lands after the inputs changed', async () => {
		const first = deferred<{ bold: bigint }>();
		take.mockReturnValueOnce(first.promise);
		const quote = create();
		await vi.advanceTimersByTimeAsync(INPUT_DEBOUNCE_MS);
		expect(take).toHaveBeenCalledTimes(1);

		change({ amount: 2n });
		await vi.advanceTimersByTimeAsync(INPUT_DEBOUNCE_MS);
		expect(quote.current).toEqual({ bold: 20_000n, amount: 2n, leverage: 2 });

		first.resolve({ bold: 99n });
		await vi.advanceTimersByTimeAsync(0);
		expect(quote.current).toEqual({ bold: 20_000n, amount: 2n, leverage: 2 });
	});

	describe('when the inputs are not wanted', () => {
		it('takes no quote', async () => {
			form.wanted = false;
			const quote = create();
			await vi.advanceTimersByTimeAsync(1000);

			expect(take).not.toHaveBeenCalled();
			expect(quote.current).toBe(null);
			expect(quote.loading).toBe(false);
		});

		it('drops the quote it had, and takes another when they are wanted again', async () => {
			const quote = create();
			await vi.advanceTimersByTimeAsync(INPUT_DEBOUNCE_MS);
			expect(quote.current).not.toBe(null);

			change({ wanted: false });
			expect(quote.current).toBe(null);

			change({ wanted: true });
			await vi.advanceTimersByTimeAsync(INPUT_DEBOUNCE_MS);
			expect(take).toHaveBeenCalledTimes(2);
			expect(quote.current).not.toBe(null);
		});
	});

	describe('when the quote fails', () => {
		it('says the exchange can’t fill a swap this size', async () => {
			take.mockRejectedValue(new InsufficientLiquidityError());
			const quote = create();
			await vi.advanceTimersByTimeAsync(INPUT_DEBOUNCE_MS);

			expect(quote.current).toBe(null);
			expect(quote.noLiquidity).toBe(true);
			expect(quote.unavailable).toBe(false);
		});

		it('says the swap couldn’t be quoted, for any other failure', async () => {
			take.mockRejectedValue(new Error('rpc down'));
			const quote = create();
			await vi.advanceTimersByTimeAsync(INPUT_DEBOUNCE_MS);

			expect(quote.current).toBe(null);
			expect(quote.noLiquidity).toBe(false);
			expect(quote.unavailable).toBe(true);
		});

		it('says how much Balancer can lend when the flash loan is more than that', async () => {
			take.mockRejectedValue(new FlashLoanTooLargeError(5n));
			const quote = create();
			await vi.advanceTimersByTimeAsync(INPUT_DEBOUNCE_MS);

			expect(quote.current).toBe(null);
			expect(quote.flashLoanLimit).toBe(5n);
			expect(quote.noLiquidity).toBe(false);
			expect(quote.unavailable).toBe(false);
		});

		// The vault lent its collateral out between two reads: the quote kept
		// from before would revert with BAL#528
		it('drops the quote it has when a reload finds Balancer can no longer lend it', async () => {
			const quote = create();
			await vi.advanceTimersByTimeAsync(INPUT_DEBOUNCE_MS);
			expect(quote.current).not.toBe(null);
			take.mockRejectedValueOnce(new FlashLoanTooLargeError(5n));

			await vi.advanceTimersByTimeAsync(BLOCK_TIME_MS);

			expect(quote.current).toBe(null);
			expect(quote.flashLoanLimit).toBe(5n);
		});

		// The quote is taken again at the next block: while that runs, the quote kept from before must stay set aside, or
		// the submit turns on and the warning goes until the reload fails again
		it('keeps that quote set aside, and the limit shown, while the next reload runs', async () => {
			const quote = create();
			await vi.advanceTimersByTimeAsync(INPUT_DEBOUNCE_MS);
			take.mockRejectedValueOnce(new FlashLoanTooLargeError(5n));
			await vi.advanceTimersByTimeAsync(BLOCK_TIME_MS);
			expect(quote.flashLoanLimit).toBe(5n);
			const reload = deferred<{ bold: bigint }>();
			take.mockReturnValueOnce(reload.promise);

			await vi.advanceTimersByTimeAsync(BLOCK_TIME_MS);
			expect(take).toHaveBeenCalledTimes(3);
			expect(quote.loading).toBe(false);
			expect(quote.current).toBe(null);
			expect(quote.flashLoanLimit).toBe(5n);

			reload.resolve({ bold: 10_000n });
			await vi.advanceTimersByTimeAsync(0);
			expect(quote.current).toEqual({ bold: 10_000n, amount: 1n, leverage: 2 });
			expect(quote.flashLoanLimit).toBe(null);
		});

		it('says nothing is wrong while the quote is still being taken', () => {
			const quote = create();

			expect(quote.loading).toBe(true);
			expect(quote.noLiquidity).toBe(false);
			expect(quote.unavailable).toBe(false);
		});

		it('says neither of a quote that worked', async () => {
			const quote = create();
			await vi.advanceTimersByTimeAsync(INPUT_DEBOUNCE_MS);

			expect(quote.noLiquidity).toBe(false);
			expect(quote.unavailable).toBe(false);
		});
	});

	describe('keeping up with the pool', () => {
		// It was taken again every 30 s, which is no number of blocks; the pools
		// move once a block at most
		it('takes the quote again once a block, keeping the old one meanwhile', async () => {
			const quote = create();
			await vi.advanceTimersByTimeAsync(INPUT_DEBOUNCE_MS);
			const reload = deferred<{ bold: bigint }>();
			take.mockReturnValueOnce(reload.promise);

			// The re-read ticks from when the form was made, and waits out the
			// debounce as a change of inputs does
			await vi.advanceTimersByTimeAsync(BLOCK_TIME_MS - INPUT_DEBOUNCE_MS - 1);
			expect(take).toHaveBeenCalledTimes(1);
			await vi.advanceTimersByTimeAsync(1 + INPUT_DEBOUNCE_MS);
			expect(take).toHaveBeenCalledTimes(2);
			expect(quote.current).toEqual({ bold: 10_000n, amount: 1n, leverage: 2 });

			reload.resolve({ bold: 10_100n });
			await vi.advanceTimersByTimeAsync(0);
			expect(quote.current).toEqual({ bold: 10_100n, amount: 1n, leverage: 2 });
		});

		// It was kept, and could be sent for as long as the reloads went on
		// failing: beside "Not enough liquidity", or with nothing said at all
		it.each([
			['the exchange can’t fill it any more', new InsufficientLiquidityError(), 'noLiquidity'],
			['it could not be asked', new Error('rpc down'), 'unavailable']
		] as const)(
			'sets the quote it has aside when a reload finds that %s, until one lands',
			async (_, failure, says) => {
				const quote = create();
				await vi.advanceTimersByTimeAsync(INPUT_DEBOUNCE_MS);
				take.mockRejectedValueOnce(failure);

				await vi.advanceTimersByTimeAsync(BLOCK_TIME_MS);
				expect(take).toHaveBeenCalledTimes(2);
				expect(quote.current).toBe(null);
				expect(quote[says]).toBe(true);

				await vi.advanceTimersByTimeAsync(BLOCK_TIME_MS);
				expect(quote.current).toEqual({ bold: 10_000n, amount: 1n, leverage: 2 });
				expect(quote[says]).toBe(false);
			}
		);

		// A step built from the quote reverted in its simulation: the modal offers
		// Start again, and the form behind it must not hand over the same terms
		it('drops a quote the market has moved past, and takes a fresh one at once', async () => {
			const quote = create();
			await vi.advanceTimersByTimeAsync(INPUT_DEBOUNCE_MS);
			const fresh = deferred<{ bold: bigint }>();
			take.mockReturnValueOnce(fresh.promise);

			drop(['quotes']);
			expect(quote.current).toBe(null);
			await vi.advanceTimersByTimeAsync(INPUT_DEBOUNCE_MS);
			expect(take).toHaveBeenCalledTimes(2);
			expect(quote.current).toBe(null);
			expect(quote.loading).toBe(true);

			// The same figures from a fresh read are a fresh quote
			fresh.resolve({ bold: 10_000n });
			await vi.advanceTimersByTimeAsync(0);
			expect(quote.current).toEqual({ bold: 10_000n, amount: 1n, leverage: 2 });
		});

		// The dropped quote is no quote to go on with
		it('says the swap is unavailable when the quote after a revert fails', async () => {
			const quote = create();
			await vi.advanceTimersByTimeAsync(INPUT_DEBOUNCE_MS);
			take.mockRejectedValueOnce(new Error('rpc down'));

			drop(['quotes']);
			await vi.advanceTimersByTimeAsync(0);

			expect(quote.current).toBe(null);
			expect(quote.unavailable).toBe(true);
		});

		it('stops reloading once the form is gone', async () => {
			create();
			await vi.advanceTimersByTimeAsync(INPUT_DEBOUNCE_MS);
			leaveModels();

			await vi.advanceTimersByTimeAsync(5 * BLOCK_TIME_MS);
			expect(take).toHaveBeenCalledTimes(1);
		});
	});
});

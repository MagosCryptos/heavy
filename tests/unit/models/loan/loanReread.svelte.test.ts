import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { flushSync } from 'svelte';
import type { Loan } from '#lib/types/index.js';
import { WAD, makeLoan, makeScope, makeTrove } from '../../../mocks/loanFixtures.js';

/**
 * The loan page reads the loan again once a block, and each read is a new
 * object, a block's interest on. What a tab read for the loan (a balance, a
 * fee, a delegate, a quote) is the same read after it: it must not start over,
 * and its value must not leave the screen meanwhile. The readers under the
 * tabs' reads are mocked; the reads themselves are real.
 */

const ACCOUNT = '0x1111111111111111111111111111111111111111' as const;
const MANAGER = '0x2222222222222222222222222222222222222222' as const;
// A block's interest on 10,000 BOLD at 5.5%
const INTEREST = 17_000000000000n;

const wallet = vi.hoisted(() => ({
	isConnected: true,
	address: '0x1111111111111111111111111111111111111111'
}));
const readDelegate = vi.hoisted(() => vi.fn());
vi.mock('#lib/stores/index.js', () => ({
	wallet,
	prices: { getPrice: () => 2000, getRawPrice: () => 2000n * 10n ** 18n },
	safetyMode: { getBranchTotals: () => null },
	protocolStats: { getDebtInFront: () => null },
	delegates: { readDelegate },
	shutdown: { isBranchShutdown: () => false }
}));

const readCollateralBalance = vi.hoisted(() => vi.fn());
const readBoldBalance = vi.hoisted(() => vi.fn());
vi.mock('#lib/internals/web3/index.js', async (importOriginal) => ({
	...(await importOriginal<typeof import('#lib/internals/web3/index.js')>()),
	readCollateralBalance,
	readBoldBalance
}));
const predictAdjustTroveUpfrontFee = vi.hoisted(() => vi.fn());
const predictAdjustInterestRateUpfrontFee = vi.hoisted(() => vi.fn());
vi.mock('#lib/internals/troves/fees.js', async (importOriginal) => ({
	...(await importOriginal<typeof import('#lib/internals/troves/fees.js')>()),
	predictAdjustTroveUpfrontFee,
	predictAdjustInterestRateUpfrontFee
}));
const quoteLeverageChange = vi.hoisted(() => vi.fn());
const quoteExactOutput = vi.hoisted(() => vi.fn());
vi.mock('#lib/internals/leverage/quotes.js', async (importOriginal) => ({
	...(await importOriginal<typeof import('#lib/internals/leverage/quotes.js')>()),
	quoteLeverageChange,
	quoteExactOutput
}));
vi.mock('#lib/internals/leverage/flashLoans.js', async (importOriginal) => ({
	...(await importOriginal<typeof import('#lib/internals/leverage/flashLoans.js')>()),
	assertFlashLoanable: vi.fn(async () => {})
}));
const getLatestTroveData = vi.hoisted(() => vi.fn());
vi.mock('#lib/internals/troves/troveData.js', async (importOriginal) => ({
	...(await importOriginal<typeof import('#lib/internals/troves/troveData.js')>()),
	getLatestTroveData
}));

const { AdjustLoanForm } = await import('#lib/models/loan/adjustLoan.svelte.js');
const { RateChangeForm } = await import('#lib/models/loan/rateChange.svelte.js');
const { LeverageChangeForm } = await import('#lib/models/loan/leverageChange.svelte.js');
const { CloseLoanForm } = await import('#lib/models/loan/closeLoan.svelte.js');
const { BLOCK_TIME_MS, INPUT_DEBOUNCE_MS } = await import('#lib/utils/timing.js');

const scope = $state(makeScope());
let destroy: (() => void) | undefined;

// A tab's form, made as its page makes it and shown as the page shows it:
// `shows` reads what the page's markup does
function create<T>(make: () => T, shows: (form: T) => unknown): T {
	let form!: T;
	destroy = $effect.root(() => {
		form = make();
		$effect(() => void shows(form));
	});
	flushSync();
	return form;
}

/** The loan as the next block's read has it: the same trove, as new objects, a block's interest on */
function nextRead() {
	const trove: Loan = { ...scope.trove!, debt: scope.trove!.debt + INTEREST };
	scope.trove = trove;
	scope.loan = makeLoan(trove);
	flushSync();
}

const flush = () => vi.advanceTimersByTimeAsync(0);
const never = () => new Promise<never>(() => {});

beforeEach(() => {
	vi.useFakeTimers();
	Object.assign(scope, makeScope());
	readCollateralBalance.mockReset().mockResolvedValue(1n * WAD);
	readBoldBalance.mockReset().mockResolvedValue(50_000n * WAD);
	predictAdjustTroveUpfrontFee.mockReset().mockResolvedValue(5n * WAD);
	predictAdjustInterestRateUpfrontFee.mockReset().mockResolvedValue(5n * WAD);
	readDelegate.mockReset();
	quoteLeverageChange.mockReset();
	quoteExactOutput.mockReset();
	// A new object at every read, as the chain's answer is
	getLatestTroveData.mockReset().mockImplementation(async () => ({
		recordedDebt: 10_000n * WAD,
		accruedInterest: 0n,
		accruedBatchManagementFee: 0n,
		redistBoldDebtGain: 0n,
		entireDebt: 10_000n * WAD,
		entireColl: 10n * WAD
	}));
});

afterEach(() => {
	destroy?.();
	destroy = undefined;
	vi.useRealTimers();
});

describe('a read of the loan on its tabs', () => {
	// It went back to null for the read, and the form then took any amount
	it('keeps Update Loan’s refusal of more collateral than the wallet holds', async () => {
		const form = create(
			() => new AdjustLoanForm(() => scope),
			(form) => form.collateralError
		);
		form.collateralAmount = '5';
		flushSync();
		await flush();
		const refusal = form.collateralError;
		expect(refusal).toBe('Insufficient ETH balance');

		nextRead();
		expect(form.collateralError).toBe(refusal);
		await flush();
		expect(readCollateralBalance).toHaveBeenCalledTimes(1);
	});

	it('does not predict Update Loan’s upfront fee again', async () => {
		const form = create(
			() => new AdjustLoanForm(() => scope),
			(form) => form.upfrontFee.current
		);
		form.debtAmount = '1000';
		flushSync();
		await vi.advanceTimersByTimeAsync(INPUT_DEBOUNCE_MS);
		expect(form.upfrontFee.current).toBe(5n * WAD);

		nextRead();
		await vi.advanceTimersByTimeAsync(INPUT_DEBOUNCE_MS);
		expect(predictAdjustTroveUpfrontFee).toHaveBeenCalledTimes(1);
	});

	// The fee row showed "—" for the read
	it('keeps the current delegate’s fee on Interest Rate', async () => {
		readDelegate.mockResolvedValue({ address: MANAGER, fee: 0.01 });
		const trove = makeTrove({ isInBatch: true, batchManager: MANAGER });
		Object.assign(scope, makeScope(trove));
		const form = create(
			() => new RateChangeForm(() => scope),
			(form) => form.currentFee
		);
		await flush();
		expect(form.currentFee).toBe(0.01);

		nextRead();
		expect(form.currentFee).toBe(0.01);
		await flush();
		expect(readDelegate).toHaveBeenCalledTimes(1);
	});

	it('does not predict Interest Rate’s upfront fee again', async () => {
		const form = create(
			() => new RateChangeForm(() => scope),
			(form) => form.upfrontFee.current
		);
		form.interestRate = '7';
		form.markEdited();
		flushSync();
		await vi.advanceTimersByTimeAsync(INPUT_DEBOUNCE_MS);
		expect(form.upfrontFee.current).toBe(5n * WAD);

		nextRead();
		await vi.advanceTimersByTimeAsync(INPUT_DEBOUNCE_MS);
		expect(predictAdjustInterestRateUpfrontFee).toHaveBeenCalledTimes(1);
	});

	// The interest moved the flash loan, so the quote no longer matched and
	// the change couldn't be sent until another was taken: every block
	it('keeps Leverage’s quote, and takes the next one a block later, sized from the new debt', async () => {
		quoteLeverageChange.mockImplementation(async (_direction, flashLoanAmount: bigint) => ({
			boldAmount: flashLoanAmount * 2000n,
			priceImpact: 0.001
		}));
		Object.assign(scope, makeScope(undefined, { leverable: true }));
		const form = create(
			() => new LeverageChangeForm(() => scope),
			(form) => form.currentQuote
		);
		form.setTarget(2.5);
		flushSync();
		await vi.advanceTimersByTimeAsync(INPUT_DEBOUNCE_MS);
		const first = form.currentQuote;
		expect(first?.flashLoanAmount).toBe(25n * 10n ** 17n);

		nextRead();
		expect(form.currentQuote).toBe(first);
		expect(form.request(ACCOUNT)?.request.flashLoanAmount).toBe(first?.flashLoanAmount);

		// The block's quote: the old one stays until it lands
		let land!: (quote: { boldAmount: bigint; priceImpact: number }) => void;
		quoteLeverageChange.mockImplementationOnce(() => new Promise((resolve) => (land = resolve)));
		await vi.advanceTimersByTimeAsync(BLOCK_TIME_MS - INPUT_DEBOUNCE_MS);
		await vi.advanceTimersByTimeAsync(INPUT_DEBOUNCE_MS);
		expect(quoteLeverageChange).toHaveBeenCalledTimes(2);
		const resized = quoteLeverageChange.mock.calls[1]![1] as bigint;
		expect(resized).toBeLessThan(first!.flashLoanAmount);
		expect(form.currentQuote).toBe(first);

		land({ boldAmount: resized * 2000n, priceImpact: 0.001 });
		await flush();
		expect(form.request(ACCOUNT)?.request.flashLoanAmount).toBe(resized);
		// The preview is of the flash loan sent, not of one sized since
		nextRead();
		expect(form.projectedCollWei).toBe(10n * WAD + resized);
	});

	// The Close button went off for the read, and for every re-quote after it
	describe('Close, repaying from collateral', () => {
		async function closeForm() {
			quoteExactOutput.mockResolvedValueOnce(5n * WAD).mockImplementation(never);
			Object.assign(scope, makeScope(undefined, { mode: 'multiply', leverable: true }));
			const form = create(
				() => new CloseLoanForm(() => scope),
				(form) => [form.totalDebt, form.quoteState, form.canClose]
			);
			form.confirmed = true;
			flushSync();
			await flush();
			expect(form.repayFromCollateral).toBe(true);
			expect(form.canClose).toBe(true);
			return form;
		}

		it('reads neither the debt nor the quote again', async () => {
			const form = await closeForm();

			nextRead();
			await flush();
			expect(form.canClose).toBe(true);
			expect(getLatestTroveData).toHaveBeenCalledTimes(1);
			expect(quoteExactOutput).toHaveBeenCalledTimes(1);
		});

		// The last read stays up while the next loads, but not for another loan
		it('shows another loan’s debt only once it is read', async () => {
			const form = await closeForm();
			expect(form.totalDebt).toBe(10_000n * WAD);

			getLatestTroveData.mockImplementation(never);
			const other = makeTrove({ id: '0:456', troveId: '456', debt: 3_000n * WAD });
			scope.trove = other;
			scope.loan = makeLoan(other);
			flushSync();
			expect(form.totalDebt).toBe(3_000);
		});

		// The form quoted by itself as it was submitted, and the page kept the
		// figure from before until the next block
		it('quotes once more as the close is prepared, and shows what it sends', async () => {
			const form = await closeForm();
			expect(form.collateralToReceive).toBe(5n * WAD);

			quoteExactOutput.mockReset().mockResolvedValue(6n * WAD);
			const closing = await form.prepare(wallet.address as `0x${string}`);
			flushSync();

			expect(closing).toMatchObject({
				kind: 'collateral',
				request: { flashLoanAmount: 6n * WAD, minCollateralAmount: 4n * WAD }
			});
			expect(quoteExactOutput).toHaveBeenCalledTimes(1);
			expect(form.collateralToReceive).toBe(4n * WAD);
		});

		it('stays open while the quote is taken again a block later', async () => {
			const form = await closeForm();

			await vi.advanceTimersByTimeAsync(BLOCK_TIME_MS);
			expect(quoteExactOutput).toHaveBeenCalledTimes(2);
			expect(form.quoteState).toBe('idle');
			expect(form.canClose).toBe(true);
		});
	});
});

// A balance shown is read once a block: a tab reads the one its form checks
// against, and not the other
describe('what a loan tab reads of the wallet', () => {
	it('reads the collateral while Update Loan adds, and the BOLD while it repays', async () => {
		const form = create(
			() => new AdjustLoanForm(() => scope),
			(form) => [form.collateralError, form.debtError]
		);
		await flush();
		expect(readCollateralBalance).toHaveBeenCalledTimes(1);
		expect(readBoldBalance).not.toHaveBeenCalled();

		form.mode = 'remove';
		flushSync();
		await vi.advanceTimersByTimeAsync(BLOCK_TIME_MS);
		expect(readCollateralBalance).toHaveBeenCalledTimes(1);
		expect(readBoldBalance).toHaveBeenCalledTimes(2);
	});

	it('reads the BOLD on Close only while the close is paid from the wallet', async () => {
		quoteExactOutput.mockResolvedValue(5n * WAD);
		Object.assign(scope, makeScope(undefined, { mode: 'multiply', leverable: true }));
		const form = create(
			() => new CloseLoanForm(() => scope),
			(form) => [form.boldShort, form.canClose]
		);
		await flush();
		expect(form.repayFromCollateral).toBe(true);
		expect(readBoldBalance).not.toHaveBeenCalled();

		form.setRepayFromCollateral(false);
		flushSync();
		await flush();
		expect(readBoldBalance).toHaveBeenCalledTimes(1);
	});

	// The form read both itself and then asked its values to read them again
	it('reads the loan and the wallet once more as a close is prepared, for the request and the page alike', async () => {
		const form = create(
			() => new CloseLoanForm(() => scope),
			(form) => [form.totalDebt, form.boldShort]
		);
		await flush();
		expect(getLatestTroveData).toHaveBeenCalledTimes(1);
		expect(readBoldBalance).toHaveBeenCalledTimes(1);
		expect(form.boldShort).toBe(false);

		// The wallet was emptied since the page read it
		readBoldBalance.mockResolvedValue(0n);
		expect(await form.prepare(wallet.address as `0x${string}`)).toBeNull();
		flushSync();

		expect(getLatestTroveData).toHaveBeenCalledTimes(2);
		expect(readBoldBalance).toHaveBeenCalledTimes(2);
		expect(form.closeError).toContain('no longer holds enough BOLD');
		expect(form.boldShort).toBe(true);
	});
});

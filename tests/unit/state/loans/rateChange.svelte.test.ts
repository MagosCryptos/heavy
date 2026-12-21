import { describe, it, expect, vi, beforeEach } from 'vitest';
import { flushSync } from 'svelte';
import { getAddress } from 'viem';
import type { Delegate } from '#lib/types/index.js';
import { showModel } from '../../../mocks/show.svelte.js';
import { makeRethTrove, makeScope, makeTrove } from '../../../mocks/loanFixtures.js';

/**
 * The Interest Rate tab's form (its page is tested through the DOM): when a
 * typed rate counts as the loan's own, and when the field stops following it.
 */

const wallet = vi.hoisted(() => ({ isConnected: true }));

vi.mock('#lib/state/index.js', () => ({
	wallet,
	prices: { getPrice: () => 2000 },
	protocolStats: { getDebtInFront: () => null },
	delegates: { readDelegate: vi.fn() },
	safetyMode: { getBranchTotals: () => null }
}));
// What the form asks the fee of
let quoted: () => { operation: string } | null;
vi.mock('#lib/state/loans/upfrontFee.svelte.js', () => ({
	valueOfPredictedUpfrontFee: (of: typeof quoted) => {
		quoted = of;
		return { current: null, updatedAt: null };
	}
}));

// Long after the loan's last rate change
vi.mock('#lib/internals/web3/blockTime.js', () => ({ readBlockTime: async () => 1_800_000_000n }));

const { RateChangeForm } = await import('#lib/state/loans/rateChange.svelte.js');

const scope = $state(makeScope());

function create() {
	return showModel(() => new RateChangeForm(() => scope));
}

beforeEach(() => {
	Object.assign(scope, makeScope());
	wallet.isConnected = true;
});

describe('RateChangeForm', () => {
	describe('the rate field', () => {
		it('starts at the loan’s own rate, rounded to hundredths of a percent', () => {
			scope.trove = makeTrove({ interestRate: 55_550000000000000n });
			const form = create();

			expect(form.interestRate).toBe('5.56');
		});

		it('follows the loan until the user has touched it', () => {
			const form = create();
			expect(form.interestRate).toBe('5.5');

			scope.trove = makeTrove({ interestRate: 60_000000000000000n });
			flushSync();
			expect(form.interestRate).toBe('6');

			form.interestRate = '7';
			form.markEdited();
			scope.trove = makeTrove({ interestRate: 65_000000000000000n });
			flushSync();
			expect(form.interestRate).toBe('7');
		});
	});

	// A switch that has landed leaves the form as it was, and the page stays
	// open: the pick is the loan's own delegate then, and switchBatchManager
	// refuses that one
	describe('the delegate picked', () => {
		const ACCOUNT = '0x1111111111111111111111111111111111111111';
		const picked: Delegate = {
			address: '0x5aaeb6053f3e94c9b9a09f33669435e7ef1beaed',
			name: 'Steady',
			interestRate: 90_000000000000000n,
			fee: 0.001,
			boldAmount: 0n,
			constraints: {
				minInterestRate: 0n,
				maxInterestRate: 10n ** 18n,
				minInterestRateChangePeriod: 0n
			}
		};
		const loanWith = (batchManager: string | null, make = makeTrove) => {
			scope.trove = make({ isInBatch: batchManager !== null, batchManager });
			scope.loan = { ...scope.loan, batchManager };
			flushSync();
		};
		const offered = (form: ReturnType<typeof create>) => ({
			sends: form.request(ACCOUNT)?.recipeId ?? null,
			quotes: quoted()?.operation ?? null,
			reviewed: form.feeReview !== undefined
		});

		it('is joined or switched to, until the loan is with it', () => {
			const form = create();
			form.rateMode = 'delegate';
			form.pickDelegate(picked);
			flushSync();
			expect(offered(form)).toEqual({
				sends: 'setBatchManager',
				quotes: 'joinBatch',
				reviewed: true
			});

			loanWith('0x2222222222222222222222222222222222222222');
			expect(offered(form)).toEqual({
				sends: 'switchBatchManager',
				quotes: 'joinBatch',
				reviewed: true
			});

			// As the wallet or the subgraph may write it
			loanWith(getAddress(picked.address));
			expect(offered(form)).toEqual({ sends: null, quotes: null, reviewed: false });
			expect(form.isWithPicked).toBe(true);
		});

		it('is joined, switched to or left on the loan’s own branch, as a rate is changed there', async () => {
			Object.assign(scope, makeScope(makeRethTrove()));
			const form = showModel(
				() => new RateChangeForm(() => scope),
				(shown) => shown.isValid
			);
			const sent = () => {
				flushSync();
				const request = form.request(ACCOUNT);
				return [request?.recipeId, request?.branchId];
			};

			form.interestRate = '7';
			// Once the chain's time is read, which says whether it is free
			await vi.waitFor(() => expect(sent()).toEqual(['adjustInterestRate', 2]));

			form.rateMode = 'delegate';
			form.pickDelegate(picked);
			expect(sent()).toEqual(['setBatchManager', 2]);

			loanWith('0x2222222222222222222222222222222222222222', makeRethTrove);
			expect(sent()).toEqual(['switchBatchManager', 2]);

			form.rateMode = 'manual';
			expect(sent()).toEqual(['removeFromBatch', 2]);
		});
	});

	// A delegated loan leaves its batch at the batch's own rate for free; "the
	// same rate" is what the two-decimal field can show of it
	describe('keeping the rate', () => {
		it('counts a rate within half a hundredth of a point as the loan’s own, and no further', () => {
			scope.trove = makeTrove({
				isInBatch: true,
				batchManager: '0x2222222222222222222222222222222222222222'
			});
			scope.loan = { ...scope.loan, batchManager: scope.trove.batchManager };
			const form = create();

			form.interestRate = '5.505';
			flushSync();
			expect(form.keepingRate).toBe(true);

			form.interestRate = '5.494';
			flushSync();
			expect(form.keepingRate).toBe(false);

			form.interestRate = '5.506';
			flushSync();
			expect(form.keepingRate).toBe(false);
		});
	});
});

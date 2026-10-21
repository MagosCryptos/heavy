import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { flushSync } from 'svelte';
import { makeScope, makeTrove } from '../../../mocks/loanFixtures.js';

/**
 * The Interest Rate tab's form (its page is tested through the DOM): when a
 * typed rate counts as the loan's own, and when the field stops following it.
 */

const wallet = vi.hoisted(() => ({ isConnected: true }));

vi.mock('#lib/stores/index.js', () => ({
	wallet,
	prices: { getPrice: () => 2000 },
	protocolStats: { getDebtInFront: () => null },
	delegates: { fetchDelegate: vi.fn() },
	safetyMode: { getBranchTotals: () => null }
}));
vi.mock('#lib/models/loan/upfrontFee.svelte.js', () => ({
	predictedUpfrontFee: () => ({ current: null })
}));

const { RateChangeForm } = await import('#lib/models/loan/rateChange.svelte.js');

const scope = $state(makeScope());
let destroy: (() => void) | undefined;

function create() {
	let form!: InstanceType<typeof RateChangeForm>;
	destroy = $effect.root(() => {
		form = new RateChangeForm(() => scope);
	});
	flushSync();
	return form;
}

beforeEach(() => {
	Object.assign(scope, makeScope());
	wallet.isConnected = true;
});

afterEach(() => {
	destroy?.();
	destroy = undefined;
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

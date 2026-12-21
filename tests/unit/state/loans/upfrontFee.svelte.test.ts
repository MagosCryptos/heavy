import { describe, it, expect, vi, beforeEach } from 'vitest';
import { flushSync } from 'svelte';
import { leaveModels, showModel } from '../../../mocks/show.svelte.js';
import type { Address } from '#lib/types/index.js';

/**
 * The upfront fee a page shows before signing. The pages are tested through
 * the DOM; these pin which predictor each operation asks, with what, and how
 * the value behaves while the inputs move.
 */

const E18 = 10n ** 18n;
const MANAGER = '0x2222222222222222222222222222222222222222' as Address;

const predictors = vi.hoisted(() => ({
	predictOpenUpfrontFeeFor: vi.fn(),
	predictAdjustTroveUpfrontFee: vi.fn(),
	predictAdjustInterestRateUpfrontFee: vi.fn(),
	predictJoinBatchUpfrontFee: vi.fn(),
	predictRemoveFromBatchUpfrontFee: vi.fn()
}));
vi.mock('#lib/internals/troves/fees.js', () => predictors);

const { valueOfPredictedUpfrontFee } = await import('#lib/state/loans/upfrontFee.svelte.js');

type Query = Parameters<typeof valueOfPredictedUpfrontFee>[0] extends () => infer R ? R : never;

const settle = (ms = 400) => new Promise((resolve) => setTimeout(resolve, ms));

const state = $state({ query: null as Query });

function create() {
	return showModel(
		() => valueOfPredictedUpfrontFee(() => state.query),
		(fee) => fee.current
	);
}

beforeEach(() => {
	vi.clearAllMocks();
	state.query = null;
	for (const predictor of Object.values(predictors)) predictor.mockResolvedValue(E18);
});

describe('valueOfPredictedUpfrontFee', () => {
	it('is nothing, and reads nothing, while the page has no query', async () => {
		const fee = create();
		await settle();

		expect(fee.current).toBe(null);
		for (const predictor of Object.values(predictors)) expect(predictor).not.toHaveBeenCalled();
	});

	it('asks the open predictor, with the batch manager when the trove joins one', async () => {
		state.query = { operation: 'open', branchId: 1, debt: 100n, rate: 55n, batchManager: MANAGER };
		const fee = create();
		await settle();

		expect(predictors.predictOpenUpfrontFeeFor).toHaveBeenCalledWith(1, 100n, 55n, MANAGER);
		expect(fee.current).toBe(E18);
	});

	it('asks the debt predictor for a debt increase, with the trove id as a bigint', async () => {
		state.query = { operation: 'adjustDebt', branchId: 2, troveId: '77', debt: 5n };
		create();
		await settle();

		expect(predictors.predictAdjustTroveUpfrontFee).toHaveBeenCalledWith(2, 77n, 5n);
	});

	it('asks the rate predictor for a rate change', async () => {
		state.query = { operation: 'adjustRate', branchId: 0, troveId: '8', rate: 60n };
		create();
		await settle();

		expect(predictors.predictAdjustInterestRateUpfrontFee).toHaveBeenCalledWith(0, 8n, 60n);
	});

	it('asks the join predictor for joining a batch', async () => {
		state.query = { operation: 'joinBatch', branchId: 0, troveId: '8', batchManager: MANAGER };
		create();
		await settle();

		expect(predictors.predictJoinBatchUpfrontFee).toHaveBeenCalledWith(0, 8n, MANAGER);
	});

	it('asks the leave predictor for leaving a batch, at the rate given', async () => {
		state.query = { operation: 'removeFromBatch', branchId: 0, troveId: '8', rate: 61n };
		create();
		await settle();

		expect(predictors.predictRemoveFromBatchUpfrontFee).toHaveBeenCalledWith(0, 8n, 61n);
	});

	it('shows no fee from an earlier visit to the page while it is predicted again', async () => {
		state.query = { operation: 'adjustRate', branchId: 0, troveId: '8', rate: 60n };
		create();
		await settle();
		leaveModels();
		await settle(0);

		predictors.predictAdjustInterestRateUpfrontFee.mockReturnValue(new Promise(() => {}));
		const fee = create();

		expect(fee.current).toBe(null);
		expect(fee.loading).toBe(true);
	});

	it('keeps the last fee while the next is read, and drops it when there is nothing to quote', async () => {
		state.query = { operation: 'adjustRate', branchId: 0, troveId: '8', rate: 60n };
		const fee = create();
		await settle();
		expect(fee.current).toBe(E18);

		predictors.predictAdjustInterestRateUpfrontFee.mockReturnValue(new Promise(() => {}));
		state.query = { operation: 'adjustRate', branchId: 0, troveId: '8', rate: 61n };
		flushSync();
		await settle();
		expect(fee.current).toBe(E18);

		state.query = null;
		flushSync();
		await settle();
		expect(fee.current).toBe(null);
	});

	it('waits for typing to stop before it reads', async () => {
		state.query = { operation: 'adjustRate', branchId: 0, troveId: '8', rate: 60n };
		create();
		await settle(50);

		expect(predictors.predictAdjustInterestRateUpfrontFee).not.toHaveBeenCalled();
		await settle();
		expect(predictors.predictAdjustInterestRateUpfrontFee).toHaveBeenCalledTimes(1);
	});

	it('counts a trove id that is not a number as a failed prediction, not a broken page', async () => {
		const error = vi.spyOn(console, 'error').mockImplementation(() => {});
		state.query = { operation: 'adjustDebt', branchId: 0, troveId: 'x', debt: 1n };
		const fee = create();
		await settle();

		expect(fee.error).not.toBeNull();
		expect(fee.current).toBe(null);
		error.mockRestore();
	});
});

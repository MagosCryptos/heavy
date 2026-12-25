import { describe, it, expect, beforeEach, vi } from 'vitest';
import type { WriteContract } from '#lib/web3state/index.js';
import type {
	SetBatchManagerRequest,
	SwitchBatchManagerRequest,
	RemoveFromBatchRequest
} from '#lib/internals/recipes/types.js';
import { contractAddress, standInWriteContract, placeholderContracts } from '../mocks/realAbis.js';

const MOCK_ACCOUNT = '0x1234567890123456789012345678901234567890' as const;
const MOCK_BATCH_MANAGER = '0x9999999999999999999999999999999999999999' as const;
const MOCK_TX_HASH =
	'0xabcdef1234567890abcdef1234567890abcdef1234567890abcdef1234567890' as `0x${string}`;
const MOCK_TROVE_ID = '12345';

const JOIN_FEE = 100n;
const REMOVE_FEE = 50n;
// What the form showed, a little before the fees above were predicted
const SHOWN_JOIN_FEE = 98n;
const SHOWN_REMOVE_FEE = 49n;
// The batch's current rate, between its 4% minimum and 8% maximum
const BATCH_RATE = 65000000000000000n;

/** The place in the list of loans for a rate: another for each */
const hintsAt = (rate: bigint) => ({ upperHint: rate + 1n, lowerHint: rate + 2n });

let mockReadContract: ReturnType<typeof vi.fn>;
let mockWriteContract: ReturnType<typeof vi.fn>;
// What a step's `send` is handed here in place of the one its transaction would
// hand it: the call, checked against its ABI, goes to the test's mock
let writeContract: WriteContract;

function makeSetRequest(overrides: Partial<SetBatchManagerRequest> = {}): SetBatchManagerRequest {
	return {
		recipeId: 'setBatchManager',
		account: MOCK_ACCOUNT,
		branchId: 1,
		troveId: MOCK_TROVE_ID,
		batchManager: MOCK_BATCH_MANAGER,
		shownFee: SHOWN_JOIN_FEE,
		...overrides
	};
}

function makeSwitchRequest(
	overrides: Partial<SwitchBatchManagerRequest> = {}
): SwitchBatchManagerRequest {
	return {
		recipeId: 'switchBatchManager',
		account: MOCK_ACCOUNT,
		branchId: 1,
		troveId: MOCK_TROVE_ID,
		newBatchManager: MOCK_BATCH_MANAGER,
		currentInterestRate: 45000000000000000n,
		newInterestRate: 60000000000000000n,
		shownFee: SHOWN_JOIN_FEE,
		...overrides
	};
}

function makeRemoveRequest(
	overrides: Partial<RemoveFromBatchRequest> = {}
): RemoveFromBatchRequest {
	return {
		recipeId: 'removeFromBatch',
		account: MOCK_ACCOUNT,
		branchId: 1,
		troveId: MOCK_TROVE_ID,
		newInterestRate: 55000000000000000n,
		shownFee: SHOWN_REMOVE_FEE,
		...overrides
	};
}

describe('BatchDelegation Flow Integration', () => {
	beforeEach(async () => {
		vi.clearAllMocks();
		vi.resetModules();

		mockWriteContract = vi.fn().mockResolvedValue(MOCK_TX_HASH);
		writeContract = standInWriteContract(mockWriteContract);
		mockReadContract = vi.fn(async (_config: unknown, params: { functionName: string }) => {
			if (params.functionName === 'predictJoinBatchInterestRateUpfrontFee') return JOIN_FEE;
			if (params.functionName === 'predictRemoveFromBatchUpfrontFee') return REMOVE_FEE;
			if (params.functionName === 'getLatestBatchData') return { annualInterestRate: BATCH_RATE };
			throw new Error(`Unexpected readContract: ${params.functionName}`);
		});

		vi.doMock('viem/actions', async (importOriginal) => ({
			...(await importOriginal<typeof import('viem/actions')>()),
			waitForTransactionReceipt: vi.fn().mockResolvedValue({ status: 'success' })
		}));
		vi.doMock('@wagmi/core', () => ({
			readContract: mockReadContract,
			getBlockNumber: vi.fn().mockResolvedValue(0n),
			getBlock: vi.fn().mockResolvedValue({
				number: 0n,
				hash: '0x0000000000000000000000000000000000000000000000000000000000000001'
			}),
			getClient: vi.fn()
		}));

		vi.doMock('#lib/internals/web3/index.js', () => ({
			CHAIN_CONFIG: { id: 1, name: 'Ethereum' },
			wagmiConfig: { chains: [], getClient: () => ({}) },
			getBranch: vi.fn((branchId: number) => ({ id: branchId, symbol: 'WSTETH' })),
			...placeholderContracts()
		}));

		vi.doMock('#lib/internals/troves/hints.js', () => ({
			getTroveOperationHints: vi.fn(async (_branchId: number, rate: bigint) => hintsAt(rate))
		}));
	});

	describe('setBatchManager (join a batch)', () => {
		it('calls setInterestBatchManager with exactly the 5 ABI arguments in order', async () => {
			const { getSetBatchManagerSteps } = await import('#lib/internals/recipes/batchDelegation.js');
			const steps = await getSetBatchManagerSteps(makeSetRequest());
			expect(steps).toHaveLength(1);

			await steps[0]!.send(writeContract);

			expect(mockWriteContract).toHaveBeenCalledTimes(1);
			const call = mockWriteContract.mock.calls[0]![0];
			expect(call.functionName).toBe('setInterestBatchManager');
			expect(call.address).toBe(contractAddress('BorrowerOperations', 1));
			// [troveId, batchManager, upperHint, lowerHint, maxUpfrontFee]
			expect(call.args).toEqual([
				12345n,
				MOCK_BATCH_MANAGER,
				hintsAt(BATCH_RATE).upperHint,
				hintsAt(BATCH_RATE).lowerHint,
				(SHOWN_JOIN_FEE * 110n) / 100n
			]);
		});

		it('predicts the join fee for the right trove and batch', async () => {
			const { getSetBatchManagerSteps } = await import('#lib/internals/recipes/batchDelegation.js');
			const steps = await getSetBatchManagerSteps(makeSetRequest());
			await steps[0]!.send(writeContract);

			const predictCall = mockReadContract.mock.calls.find(
				(c) => c[1].functionName === 'predictJoinBatchInterestRateUpfrontFee'
			);
			expect(predictCall).toBeDefined();
			expect(predictCall![1].args).toEqual([1n, 12345n, MOCK_BATCH_MANAGER]);
		});

		// Hints for the bottom of the batch's range pointed the insertion at
		// the wrong place in the list (gas only)
		it("takes the insertion hints at the batch's current rate", async () => {
			const hints = await import('#lib/internals/troves/hints.js');
			const { getSetBatchManagerSteps } = await import('#lib/internals/recipes/batchDelegation.js');
			const steps = await getSetBatchManagerSteps(makeSetRequest());
			await steps[0]!.send(writeContract);

			const batchRead = mockReadContract.mock.calls.find(
				(c) => c[1].functionName === 'getLatestBatchData'
			);
			expect(batchRead![1]).toMatchObject({
				address: contractAddress('TroveManager', 1),
				args: [MOCK_BATCH_MANAGER]
			});
			expect(vi.mocked(hints.getTroveOperationHints)).toHaveBeenCalledWith(1, BATCH_RATE);
		});

		it('propagates fee-prediction failures instead of submitting', async () => {
			const answer = mockReadContract.getMockImplementation() as (
				config: unknown,
				params: { functionName: string }
			) => Promise<unknown>;
			mockReadContract.mockImplementation(async (config, params) =>
				params.functionName === 'predictJoinBatchInterestRateUpfrontFee'
					? Promise.reject(new Error('rpc down'))
					: answer(config, params)
			);
			const { getSetBatchManagerSteps } = await import('#lib/internals/recipes/batchDelegation.js');
			const steps = await getSetBatchManagerSteps(makeSetRequest());

			await expect(steps[0]!.send(writeContract)).rejects.toThrow('rpc down');
			expect(mockWriteContract).not.toHaveBeenCalled();
		});
	});

	describe('switchBatchManager (already in a batch)', () => {
		// It was uncapped (maxUint256) while a plain join is capped a tenth over
		// the fee. A switch is a free leave and then a join.
		it('calls switchBatchManager with remove/add hints and the shown join fee plus headroom', async () => {
			const { getSwitchBatchManagerSteps } =
				await import('#lib/internals/recipes/batchDelegation.js');
			const steps = await getSwitchBatchManagerSteps(makeSwitchRequest());
			expect(steps).toHaveLength(1);

			await steps[0]!.send(writeContract);

			expect(mockWriteContract).toHaveBeenCalledTimes(1);
			const call = mockWriteContract.mock.calls[0]![0];
			expect(call.functionName).toBe('switchBatchManager');
			expect(call.address).toBe(contractAddress('BorrowerOperations', 1));
			// It leaves the list at the rate it has, and joins it at the new batch's
			const { currentInterestRate, newInterestRate } = makeSwitchRequest();
			// [troveId, removeUpper, removeLower, newManager, addUpper, addLower, maxUpfrontFee]
			expect(call.args).toEqual([
				12345n,
				hintsAt(currentInterestRate).upperHint,
				hintsAt(currentInterestRate).lowerHint,
				MOCK_BATCH_MANAGER,
				hintsAt(newInterestRate).upperHint,
				hintsAt(newInterestRate).lowerHint,
				(SHOWN_JOIN_FEE * 110n) / 100n
			]);
			const predictCall = mockReadContract.mock.calls.find(
				(c) => c[1].functionName === 'predictJoinBatchInterestRateUpfrontFee'
			);
			expect(predictCall![1].args).toEqual([1n, 12345n, MOCK_BATCH_MANAGER]);
		});
	});

	// The step predicts the fee once more as it is sent: past a tenth over the
	// one the user confirmed, nothing is
	it('sends no join, switch or leave for much more than the fee shown', async () => {
		const recipes = await import('#lib/internals/recipes/batchDelegation.js');
		const under = (fee: bigint) => ({ shownFee: (fee * 9n) / 10n });

		for (const steps of [
			await recipes.getSetBatchManagerSteps(makeSetRequest(under(JOIN_FEE))),
			await recipes.getSwitchBatchManagerSteps(makeSwitchRequest(under(JOIN_FEE))),
			await recipes.getRemoveFromBatchSteps(makeRemoveRequest(under(REMOVE_FEE)))
		]) {
			await expect(steps[0]!.send(writeContract)).rejects.toThrow('than the one you were shown');
		}
		expect(mockWriteContract).not.toHaveBeenCalled();
	});

	describe('removeFromBatch (leave a batch)', () => {
		it('calls removeFromBatch with the shown fee plus headroom', async () => {
			const { getRemoveFromBatchSteps } = await import('#lib/internals/recipes/batchDelegation.js');
			const steps = await getRemoveFromBatchSteps(makeRemoveRequest());
			expect(steps).toHaveLength(1);

			await steps[0]!.send(writeContract);

			expect(mockWriteContract).toHaveBeenCalledTimes(1);
			const call = mockWriteContract.mock.calls[0]![0];
			expect(call.functionName).toBe('removeFromBatch');
			// [troveId, newInterestRate, upperHint, lowerHint, maxUpfrontFee]
			expect(call.args).toEqual([
				12345n,
				55000000000000000n,
				hintsAt(55000000000000000n).upperHint,
				hintsAt(55000000000000000n).lowerHint,
				(SHOWN_REMOVE_FEE * 110n) / 100n
			]);
		});

		// "Leaving your delegate at its current rate is free at any time": not
		// once the delegate has moved that rate, which the page has yet to read
		it('does not leave a batch the form called free to leave once the chain would charge for it', async () => {
			const { getRemoveFromBatchSteps } = await import('#lib/internals/recipes/batchDelegation.js');
			const steps = await getRemoveFromBatchSteps(makeRemoveRequest({ shownFee: 0n }));

			await expect(steps[0]!.send(writeContract)).rejects.toThrow(
				'This change was free when you started'
			);
			expect(mockWriteContract).not.toHaveBeenCalled();
		});

		it('predicts the remove fee for the new rate', async () => {
			const { getRemoveFromBatchSteps } = await import('#lib/internals/recipes/batchDelegation.js');
			const steps = await getRemoveFromBatchSteps(makeRemoveRequest());
			await steps[0]!.send(writeContract);

			const predictCall = mockReadContract.mock.calls.find(
				(c) => c[1].functionName === 'predictRemoveFromBatchUpfrontFee'
			);
			expect(predictCall).toBeDefined();
			expect(predictCall![1].args).toEqual([1n, 12345n, 55000000000000000n]);
		});
	});
});

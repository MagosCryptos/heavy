import { describe, it, expect, beforeEach, vi } from 'vitest';
import type {
	SetBatchManagerRequest,
	SwitchBatchManagerRequest,
	RemoveFromBatchRequest
} from '#lib/transactions/types.js';

const MOCK_ACCOUNT = '0x1234567890123456789012345678901234567890' as const;
const MOCK_BATCH_MANAGER = '0x9999999999999999999999999999999999999999' as const;
const MOCK_TX_HASH =
	'0xabcdef1234567890abcdef1234567890abcdef1234567890abcdef1234567890' as `0x${string}`;
const MOCK_TROVE_ID = '12345';

const JOIN_FEE = 100n;
const REMOVE_FEE = 50n;
// The batch's current rate, between its 4% minimum and 8% maximum
const BATCH_RATE = 65000000000000000n;

let mockReadContract: ReturnType<typeof vi.fn>;
let mockWriteContract: ReturnType<typeof vi.fn>;

function makeSetRequest(overrides: Partial<SetBatchManagerRequest> = {}): SetBatchManagerRequest {
	return {
		flowId: 'setBatchManager',
		account: MOCK_ACCOUNT,
		branchId: 1,
		troveId: MOCK_TROVE_ID,
		batchManager: MOCK_BATCH_MANAGER,
		minInterestRate: 40000000000000000n,
		maxInterestRate: 80000000000000000n,
		minInterestRateChangePeriod: 604800n,
		...overrides
	};
}

function makeRemoveRequest(
	overrides: Partial<RemoveFromBatchRequest> = {}
): RemoveFromBatchRequest {
	return {
		flowId: 'removeFromBatch',
		account: MOCK_ACCOUNT,
		branchId: 1,
		troveId: MOCK_TROVE_ID,
		newInterestRate: 55000000000000000n,
		...overrides
	};
}

describe('BatchDelegation Flow Integration', () => {
	beforeEach(() => {
		vi.clearAllMocks();
		vi.resetModules();

		mockWriteContract = vi.fn().mockResolvedValue(MOCK_TX_HASH);
		mockReadContract = vi.fn(async (_config: unknown, params: { functionName: string }) => {
			if (params.functionName === 'predictJoinBatchInterestRateUpfrontFee') return JOIN_FEE;
			if (params.functionName === 'predictRemoveFromBatchUpfrontFee') return REMOVE_FEE;
			if (params.functionName === 'getLatestBatchData') return { annualInterestRate: BATCH_RATE };
			throw new Error(`Unexpected readContract: ${params.functionName}`);
		});

		// Ownership is asserted by every trove flow before it builds steps (see
		// assertTroveOwner). These tests cover step composition, so stub it to a
		// pass — tests/unit/transactions/troveOwnership.test.ts covers the assert
		// itself and the fact that each flow calls it.
		vi.doMock('#lib/transactions/troveData.js', async (importOriginal) => ({
			...(await importOriginal<typeof import('#lib/transactions/troveData.js')>()),
			assertTroveOwner: vi.fn().mockResolvedValue(undefined)
		}));

		vi.doMock('@wagmi/core', () => ({
			readContract: mockReadContract,
			writeContract: mockWriteContract,
			// sendChecked simulates every write first; these pass it through
			simulateContract: vi.fn().mockResolvedValue({ result: undefined, request: {} }),
			getBlockNumber: vi.fn().mockResolvedValue(0n),
			waitForTransactionReceipt: vi.fn().mockResolvedValue({ status: 'success' })
		}));

		vi.doMock('#lib/web3/index.js', () => ({
			CHAIN_CONFIG: { id: 1, name: 'Ethereum' },
			wagmiConfig: {},
			getBranch: vi.fn((branchId: number) => ({ id: branchId, symbol: 'WSTETH' })),
			getBranchContract: vi.fn((branchId: number, contractName: string) => ({
				address: `0x${contractName}${branchId}` as `0x${string}`,
				abi: []
			})),
			getProtocolContract: vi.fn((contractName: string) => ({
				address: `0x${contractName}` as `0x${string}`,
				abi: []
			}))
		}));

		vi.doMock('#lib/transactions/hints.js', () => ({
			getTroveOperationHints: vi.fn().mockResolvedValue({ upperHint: 111n, lowerHint: 222n })
		}));
	});

	describe('setBatchManager (join a batch)', () => {
		it('calls setInterestBatchManager with exactly the 5 ABI arguments in order', async () => {
			const { getSetBatchManagerSteps } =
				await import('#lib/transactions/flows/batchDelegation.js');
			const steps = await getSetBatchManagerSteps(makeSetRequest());
			expect(steps).toHaveLength(1);

			await steps[0].execute();

			expect(mockWriteContract).toHaveBeenCalledTimes(1);
			const call = mockWriteContract.mock.calls[0][1];
			expect(call.functionName).toBe('setInterestBatchManager');
			expect(call.address).toBe('0xBorrowerOperations1');
			// [troveId, batchManager, upperHint, lowerHint, maxUpfrontFee]
			expect(call.args).toEqual([12345n, MOCK_BATCH_MANAGER, 111n, 222n, (JOIN_FEE * 110n) / 100n]);
		});

		it('predicts the join fee for the right trove and batch', async () => {
			const { getSetBatchManagerSteps } =
				await import('#lib/transactions/flows/batchDelegation.js');
			const steps = await getSetBatchManagerSteps(makeSetRequest());
			await steps[0].execute();

			const predictCall = mockReadContract.mock.calls.find(
				(c) => c[1].functionName === 'predictJoinBatchInterestRateUpfrontFee'
			);
			expect(predictCall).toBeDefined();
			expect(predictCall![1].args).toEqual([1n, 12345n, MOCK_BATCH_MANAGER]);
		});

		// Hints for the bottom of the batch's range pointed the insertion at
		// the wrong place in the list (gas only)
		it("takes the insertion hints at the batch's current rate", async () => {
			const hints = await import('#lib/transactions/hints.js');
			const { getSetBatchManagerSteps } =
				await import('#lib/transactions/flows/batchDelegation.js');
			const steps = await getSetBatchManagerSteps(makeSetRequest());
			await steps[0].execute();

			const batchRead = mockReadContract.mock.calls.find(
				(c) => c[1].functionName === 'getLatestBatchData'
			);
			expect(batchRead![1]).toMatchObject({
				address: '0xTroveManager1',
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
			const { getSetBatchManagerSteps } =
				await import('#lib/transactions/flows/batchDelegation.js');
			const steps = await getSetBatchManagerSteps(makeSetRequest());

			await expect(steps[0].execute()).rejects.toThrow('rpc down');
			expect(mockWriteContract).not.toHaveBeenCalled();
		});
	});

	describe('switchBatchManager (already in a batch)', () => {
		function makeSwitchRequest(): SwitchBatchManagerRequest {
			return {
				flowId: 'switchBatchManager',
				account: MOCK_ACCOUNT,
				branchId: 1,
				troveId: MOCK_TROVE_ID,
				newBatchManager: MOCK_BATCH_MANAGER,
				currentInterestRate: 45000000000000000n,
				newInterestRate: 60000000000000000n
			};
		}

		// It was uncapped (maxUint256) while a plain join is capped at the
		// prediction plus 10%. A switch is a free leave and then a join.
		it('calls switchBatchManager with remove/add hints and the join fee plus headroom', async () => {
			const { getSwitchBatchManagerSteps } =
				await import('#lib/transactions/flows/batchDelegation.js');
			const steps = await getSwitchBatchManagerSteps(makeSwitchRequest());
			expect(steps).toHaveLength(1);

			await steps[0].execute();

			expect(mockWriteContract).toHaveBeenCalledTimes(1);
			const call = mockWriteContract.mock.calls[0][1];
			expect(call.functionName).toBe('switchBatchManager');
			expect(call.address).toBe('0xBorrowerOperations1');
			// [troveId, removeUpper, removeLower, newManager, addUpper, addLower, maxUpfrontFee]
			expect(call.args).toEqual([
				12345n,
				111n,
				222n,
				MOCK_BATCH_MANAGER,
				111n,
				222n,
				(JOIN_FEE * 110n) / 100n
			]);
			const predictCall = mockReadContract.mock.calls.find(
				(c) => c[1].functionName === 'predictJoinBatchInterestRateUpfrontFee'
			);
			expect(predictCall![1].args).toEqual([1n, 12345n, MOCK_BATCH_MANAGER]);
		});

		it('computes hints for both the current and the new rate', async () => {
			const hints = await import('#lib/transactions/hints.js');
			const { getSwitchBatchManagerSteps } =
				await import('#lib/transactions/flows/batchDelegation.js');
			const steps = await getSwitchBatchManagerSteps(makeSwitchRequest());
			await steps[0].execute();

			const rates = vi.mocked(hints.getTroveOperationHints).mock.calls.map((c) => c[1]);
			expect(rates).toContain(45000000000000000n);
			expect(rates).toContain(60000000000000000n);
		});
	});

	describe('removeFromBatch (leave a batch)', () => {
		it('calls removeFromBatch with the predicted fee plus headroom', async () => {
			const { getRemoveFromBatchSteps } =
				await import('#lib/transactions/flows/batchDelegation.js');
			const steps = await getRemoveFromBatchSteps(makeRemoveRequest());
			expect(steps).toHaveLength(1);

			await steps[0].execute();

			expect(mockWriteContract).toHaveBeenCalledTimes(1);
			const call = mockWriteContract.mock.calls[0][1];
			expect(call.functionName).toBe('removeFromBatch');
			// [troveId, newInterestRate, upperHint, lowerHint, maxUpfrontFee]
			expect(call.args).toEqual([
				12345n,
				55000000000000000n,
				111n,
				222n,
				(REMOVE_FEE * 110n) / 100n
			]);
		});

		it('predicts the remove fee for the new rate', async () => {
			const { getRemoveFromBatchSteps } =
				await import('#lib/transactions/flows/batchDelegation.js');
			const steps = await getRemoveFromBatchSteps(makeRemoveRequest());
			await steps[0].execute();

			const predictCall = mockReadContract.mock.calls.find(
				(c) => c[1].functionName === 'predictRemoveFromBatchUpfrontFee'
			);
			expect(predictCall).toBeDefined();
			expect(predictCall![1].args).toEqual([1n, 12345n, 55000000000000000n]);
		});
	});
});

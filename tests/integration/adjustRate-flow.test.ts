import { describe, it, expect, beforeEach, vi, afterEach } from 'vitest';
import type { AdjustInterestRateRequest } from '#lib/transactions/types.js';

const MOCK_ACCOUNT = '0x1234567890123456789012345678901234567890' as const;
const MOCK_TX_HASH =
	'0xabcdef1234567890abcdef1234567890abcdef1234567890abcdef1234567890' as `0x${string}`;
const MOCK_TROVE_ID = '12345';

const NEW_RATE = 60000000000000000n; // 6%
const PREDICTED_FEE = 1000n * 10n ** 18n; // 1000 BOLD

let mockReadContract: ReturnType<typeof vi.fn>;
let mockWriteContract: ReturnType<typeof vi.fn>;

const request: AdjustInterestRateRequest = {
	flowId: 'adjustInterestRate',
	account: MOCK_ACCOUNT,
	branchId: 0,
	troveId: MOCK_TROVE_ID,
	newInterestRate: NEW_RATE
};

/**
 * Answer the reads executeAdjustRate makes, in order: SortedTroves.getSize,
 * HintHelpers.getApproxHint, SortedTroves.findInsertPosition, then
 * HintHelpers.predictAdjustInterestRateUpfrontFee.
 */
function stubReads(predictedFee = PREDICTED_FEE) {
	// readContract(config, params) — the call shape is on the second arg
	mockReadContract.mockImplementation(
		(_config: unknown, { functionName }: { functionName: string }) => {
			switch (functionName) {
				case 'getSize':
					return Promise.resolve(100n);
				case 'getApproxHint':
					return Promise.resolve([7n, 0n, 0n]);
				case 'findInsertPosition':
					return Promise.resolve([11n, 22n]);
				case 'predictAdjustInterestRateUpfrontFee':
					return Promise.resolve(predictedFee);
				default:
					return Promise.reject(new Error(`unexpected read: ${functionName}`));
			}
		}
	);
}

describe('AdjustRate flow', () => {
	beforeEach(() => {
		vi.clearAllMocks();
		vi.resetModules();

		mockReadContract = vi.fn();
		mockWriteContract = vi.fn().mockResolvedValue(MOCK_TX_HASH);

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
			getBlockNumber: vi.fn().mockResolvedValue(0n)
		}));

		vi.doMock('#lib/web3/index.js', () => ({
			CHAIN_CONFIG: { id: 1, name: 'Ethereum' },
			wagmiConfig: {},
			getBranchContract: vi.fn((branchId: number, contractName: string) => ({
				address: `0x${contractName}${branchId}` as `0x${string}`,
				abi: []
			})),
			getProtocolContract: vi.fn((contractName: string) => ({
				address: `0x${contractName}` as `0x${string}`,
				abi: []
			}))
		}));
	});

	afterEach(() => {
		vi.resetModules();
	});

	it('caps maxUpfrontFee just above the predicted fee, not at maxUint256', async () => {
		// A rate change inside the 7-day cooldown is charged roughly a week's
		// interest on the whole debt. The form shows this same prediction before
		// the user signs, so an uncapped call would let an unbounded fee through
		// whatever figure they agreed to.
		stubReads();
		const { getAdjustInterestRateSteps } = await import('#lib/transactions/flows/adjustRate.js');

		const steps = await getAdjustInterestRateSteps(request);
		await steps[0].execute();

		const args = mockWriteContract.mock.calls[0][1].args;
		expect(args[4]).toBe((PREDICTED_FEE * 110n) / 100n);
		expect(args[4]).toBeLessThan(2n ** 256n - 1n);
	});

	it('passes the trove, new rate and hints through unchanged', async () => {
		stubReads();
		const { getAdjustInterestRateSteps } = await import('#lib/transactions/flows/adjustRate.js');

		const steps = await getAdjustInterestRateSteps(request);
		await steps[0].execute();

		const call = mockWriteContract.mock.calls[0][1];
		expect(call.functionName).toBe('adjustTroveInterestRate');
		expect(call.args[0]).toBe(BigInt(MOCK_TROVE_ID));
		expect(call.args[1]).toBe(NEW_RATE);
		expect(call.args[2]).toBe(11n); // upperHint
		expect(call.args[3]).toBe(22n); // lowerHint
	});

	it('keeps the cap at 0 when the change is free', async () => {
		// Outside the cooldown the protocol charges nothing; capping at 0 means a
		// fee appearing between prediction and inclusion reverts rather than
		// being paid silently.
		stubReads(0n);
		const { getAdjustInterestRateSteps } = await import('#lib/transactions/flows/adjustRate.js');

		const steps = await getAdjustInterestRateSteps(request);
		await steps[0].execute();

		expect(mockWriteContract.mock.calls[0][1].args[4]).toBe(0n);
	});

	it('does not submit when the fee prediction fails', async () => {
		mockReadContract.mockImplementation(
			(_config: unknown, { functionName }: { functionName: string }) => {
				if (functionName === 'predictAdjustInterestRateUpfrontFee') {
					return Promise.reject(new Error('rpc down'));
				}
				if (functionName === 'getSize') return Promise.resolve(100n);
				if (functionName === 'getApproxHint') return Promise.resolve([7n, 0n, 0n]);
				return Promise.resolve([11n, 22n]);
			}
		);
		const { getAdjustInterestRateSteps } = await import('#lib/transactions/flows/adjustRate.js');

		const steps = await getAdjustInterestRateSteps(request);

		await expect(steps[0].execute()).rejects.toThrow('rpc down');
		expect(mockWriteContract).not.toHaveBeenCalled();
	});
});

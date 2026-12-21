import { describe, it, expect, beforeEach, vi, afterEach } from 'vitest';
import { tellSending } from '../mocks/sending.js';
import type { AdjustInterestRateRequest } from '#lib/internals/recipes/types.js';
import { encodingWrite, placeholderContracts } from '../mocks/realAbis.js';

const MOCK_ACCOUNT = '0x1234567890123456789012345678901234567890' as const;
const MOCK_TX_HASH =
	'0xabcdef1234567890abcdef1234567890abcdef1234567890abcdef1234567890' as `0x${string}`;
const MOCK_TROVE_ID = '12345';

const NEW_RATE = 60000000000000000n; // 6%
const PREDICTED_FEE = 1000n * 10n ** 18n; // 1000 BOLD

let mockReadContract: ReturnType<typeof vi.fn>;
let mockWriteContract: ReturnType<typeof vi.fn>;

const request: AdjustInterestRateRequest = {
	recipeId: 'adjustInterestRate',
	account: MOCK_ACCOUNT,
	branchId: 0,
	troveId: MOCK_TROVE_ID,
	newInterestRate: NEW_RATE,
	noFee: false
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
	beforeEach(async () => {
		vi.clearAllMocks();
		vi.resetModules();

		mockReadContract = vi.fn();
		mockWriteContract = vi.fn().mockResolvedValue(MOCK_TX_HASH);

		vi.doMock('@wagmi/core', () => ({
			readContract: mockReadContract,
			writeContract: encodingWrite(mockWriteContract),
			// The layer simulates every write first; these pass it through
			simulateContract: vi.fn().mockResolvedValue({ result: undefined, request: {} }),
			getBlockNumber: vi.fn().mockResolvedValue(0n),
			getBlock: vi.fn().mockResolvedValue({
				number: 0n,
				hash: '0x0000000000000000000000000000000000000000000000000000000000000001'
			}),
			getClient: vi.fn()
		}));

		vi.doMock('#lib/internals/web3/index.js', () => ({
			CHAIN_CONFIG: { id: 1, name: 'Ethereum' },
			wagmiConfig: {},
			...placeholderContracts()
		}));
		await tellSending();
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
		const { getAdjustInterestRateSteps } = await import('#lib/internals/recipes/adjustRate.js');

		const steps = await getAdjustInterestRateSteps(request);
		await steps[0]!.send();

		const args = mockWriteContract.mock.calls[0]![1].args;
		expect(args[4]).toBe((PREDICTED_FEE * 110n) / 100n);
		expect(args[4]).toBeLessThan(2n ** 256n - 1n);
	});

	it('passes the trove, new rate and hints through unchanged', async () => {
		stubReads();
		const { getAdjustInterestRateSteps } = await import('#lib/internals/recipes/adjustRate.js');

		const steps = await getAdjustInterestRateSteps(request);
		await steps[0]!.send();

		const call = mockWriteContract.mock.calls[0]![1];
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
		const { getAdjustInterestRateSteps } = await import('#lib/internals/recipes/adjustRate.js');

		const steps = await getAdjustInterestRateSteps({ ...request, noFee: true });
		await steps[0]!.send();

		expect(mockWriteContract.mock.calls[0]![1].args[4]).toBe(0n);
	});

	// It was sent all the same, capped at 10% over a fee the page had said there
	// would be none of: the form asks for no confirmation of a free change
	it('does not send a change the form called free once the chain would charge for it', async () => {
		stubReads();
		const { getAdjustInterestRateSteps } = await import('#lib/internals/recipes/adjustRate.js');
		const { Web3TermsMovedError } = await import('#lib/web3state/index.js');

		const steps = await getAdjustInterestRateSteps({ ...request, noFee: true });
		const sent = steps[0]!.send();

		await expect(sent).rejects.toThrow(
			'This change was free when you started, and would now add an upfront fee'
		);
		// Its flow is spent: started again, the page shows the fee
		await expect(sent).rejects.toBeInstanceOf(Web3TermsMovedError);
		expect(mockWriteContract).not.toHaveBeenCalled();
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
		const { getAdjustInterestRateSteps } = await import('#lib/internals/recipes/adjustRate.js');

		const steps = await getAdjustInterestRateSteps(request);

		await expect(steps[0]!.send()).rejects.toThrow('rpc down');
		expect(mockWriteContract).not.toHaveBeenCalled();
	});
});

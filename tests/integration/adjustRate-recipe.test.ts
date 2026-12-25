import { describe, it, expect, beforeEach, vi, afterEach } from 'vitest';
import type { WriteContract } from '#lib/web3state/index.js';
import type { AdjustInterestRateRequest } from '#lib/internals/recipes/types.js';
import { standInWriteContract, placeholderContracts } from '../mocks/realAbis.js';

const MOCK_ACCOUNT = '0x1234567890123456789012345678901234567890' as const;
const MOCK_TX_HASH =
	'0xabcdef1234567890abcdef1234567890abcdef1234567890abcdef1234567890' as `0x${string}`;
const MOCK_TROVE_ID = '12345';

const NEW_RATE = 60000000000000000n; // 6%
const PREDICTED_FEE = 1000n * 10n ** 18n; // 1000 BOLD

let mockReadContract: ReturnType<typeof vi.fn>;
let mockWriteContract: ReturnType<typeof vi.fn>;
// What a step's `send` is handed here in place of the one its transaction would
// hand it: the call, checked against its ABI, goes to the test's mock
let writeContract: WriteContract;

const request: AdjustInterestRateRequest = {
	recipeId: 'adjustInterestRate',
	account: MOCK_ACCOUNT,
	branchId: 0,
	troveId: MOCK_TROVE_ID,
	newInterestRate: NEW_RATE,
	shownFee: PREDICTED_FEE
};

/**
 * Answer the reads executeAdjustRate makes, in order: SortedTroves.getSize,
 * HintHelpers.getApproxHint, SortedTroves.findInsertPosition (another place
 * for each rate), then HintHelpers.predictAdjustInterestRateUpfrontFee.
 */
function stubReads(predictedFee = PREDICTED_FEE) {
	// readContract(config, params) — the call shape is on the second arg
	mockReadContract.mockImplementation(
		(_config: unknown, { functionName, args }: { functionName: string; args: bigint[] }) => {
			switch (functionName) {
				case 'getSize':
					return Promise.resolve(100n);
				case 'getApproxHint':
					return Promise.resolve([7n, 0n, 0n]);
				case 'findInsertPosition':
					return Promise.resolve([args[0]! + 1n, args[0]! + 2n]);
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
		writeContract = standInWriteContract(mockWriteContract);

		vi.doMock('viem/actions', async (importOriginal) => ({
			...(await importOriginal<typeof import('viem/actions')>()),
			readContract: mockReadContract,
			getBlockNumber: vi.fn().mockResolvedValue(0n),
			getBlock: vi.fn().mockResolvedValue({
				number: 0n,
				hash: '0x0000000000000000000000000000000000000000000000000000000000000001'
			})
		}));

		vi.doMock('#lib/internals/web3/index.js', () => ({
			CHAIN_CONFIG: { id: 1, name: 'Ethereum' },
			wagmiConfig: {},
			...placeholderContracts()
		}));
	});

	afterEach(() => {
		vi.resetModules();
	});

	// A rate change inside the 7-day cooldown is charged roughly a week's
	// interest on the whole debt, which the form shows before the user confirms.
	// The cap was a tenth over whatever the step itself predicted, however far
	// from the figure they had agreed to
	it.each([
		['the same', PREDICTED_FEE],
		['less', PREDICTED_FEE / 2n],
		['a tenth more', (PREDICTED_FEE * 110n) / 100n]
	])('caps the fee a tenth over the one shown, with %s predicted by then', async (_, predicted) => {
		stubReads(predicted);
		const { getAdjustInterestRateSteps } = await import('#lib/internals/recipes/adjustRate.js');

		const steps = await getAdjustInterestRateSteps(request);
		await steps[0]!.send(writeContract);

		expect(mockWriteContract.mock.calls[0]![0].args[4]).toBe((PREDICTED_FEE * 110n) / 100n);
	});

	it('does not send a change that would be charged more than that', async () => {
		stubReads((PREDICTED_FEE * 110n) / 100n + 1n);
		const { getAdjustInterestRateSteps } = await import('#lib/internals/recipes/adjustRate.js');
		const { Web3TermsMovedError } = await import('#lib/web3state/index.js');

		const steps = await getAdjustInterestRateSteps(request);
		const sent = steps[0]!.send(writeContract);

		await expect(sent).rejects.toThrow(
			'This change would now add an upfront fee over 10% higher than the one you were shown'
		);
		await expect(sent).rejects.toBeInstanceOf(Web3TermsMovedError);
		expect(mockWriteContract).not.toHaveBeenCalled();
	});

	// The review said it in words then, a week's interest on the whole debt
	it('caps it a tenth over its own prediction where the form had no figure', async () => {
		stubReads();
		const { getAdjustInterestRateSteps } = await import('#lib/internals/recipes/adjustRate.js');

		const steps = await getAdjustInterestRateSteps({ ...request, shownFee: null });
		await steps[0]!.send(writeContract);

		expect(mockWriteContract.mock.calls[0]![0].args[4]).toBe((PREDICTED_FEE * 110n) / 100n);
	});

	it('passes the trove, the new rate, and the hints for that rate', async () => {
		stubReads();
		const { getAdjustInterestRateSteps } = await import('#lib/internals/recipes/adjustRate.js');

		const steps = await getAdjustInterestRateSteps(request);
		await steps[0]!.send(writeContract);

		const call = mockWriteContract.mock.calls[0]![0];
		expect(call.functionName).toBe('adjustTroveInterestRate');
		expect(call.args[0]).toBe(BigInt(MOCK_TROVE_ID));
		expect(call.args[1]).toBe(NEW_RATE);
		expect(call.args[2]).toBe(NEW_RATE + 1n); // upperHint
		expect(call.args[3]).toBe(NEW_RATE + 2n); // lowerHint
	});

	it('keeps the cap at 0 when the change is free', async () => {
		// Outside the cooldown the protocol charges nothing; capping at 0 means a
		// fee appearing between prediction and inclusion reverts rather than
		// being paid silently.
		stubReads(0n);
		const { getAdjustInterestRateSteps } = await import('#lib/internals/recipes/adjustRate.js');

		const steps = await getAdjustInterestRateSteps({ ...request, shownFee: 0n });
		await steps[0]!.send(writeContract);

		expect(mockWriteContract.mock.calls[0]![0].args[4]).toBe(0n);
	});

	// It was sent all the same, capped at 10% over a fee the page had said there
	// would be none of: the form asks for no confirmation of a free change
	it('does not send a change the form called free once the chain would charge for it', async () => {
		stubReads();
		const { getAdjustInterestRateSteps } = await import('#lib/internals/recipes/adjustRate.js');
		const { Web3TermsMovedError } = await import('#lib/web3state/index.js');

		const steps = await getAdjustInterestRateSteps({ ...request, shownFee: 0n });
		const sent = steps[0]!.send(writeContract);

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

		await expect(steps[0]!.send(writeContract)).rejects.toThrow('rpc down');
		expect(mockWriteContract).not.toHaveBeenCalled();
	});
});

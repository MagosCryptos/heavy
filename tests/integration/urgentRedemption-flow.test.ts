import { describe, it, expect, beforeEach, vi, afterEach } from 'vitest';
import type { UrgentRedemptionRequest } from '#lib/transactions/types.js';
import type { Address } from '#lib/types/index.js';

const MOCK_ACCOUNT = '0x1234567890123456789012345678901234567890' as Address;
const MOCK_TX_HASH =
	'0xabcdef1234567890abcdef1234567890abcdef1234567890abcdef1234567890' as `0x${string}`;

const ONE = 10n ** 18n;
const TROVE_IDS = [111n, 222n, 333n];

let mockReadContract: ReturnType<typeof vi.fn>;
let mockWriteContract: ReturnType<typeof vi.fn>;

describe('Urgent Redemption Flow Integration', () => {
	beforeEach(() => {
		vi.clearAllMocks();
		vi.resetModules();

		mockReadContract = vi.fn();
		mockWriteContract = vi.fn().mockResolvedValue(MOCK_TX_HASH);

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

	function baseRequest(overrides: Partial<UrgentRedemptionRequest> = {}): UrgentRedemptionRequest {
		return {
			flowId: 'urgentRedemption',
			account: MOCK_ACCOUNT,
			branchId: 1,
			boldAmount: 1000n * ONE,
			troveIds: TROVE_IDS,
			minCollateral: (99n * ONE) / 100n,
			...overrides
		};
	}

	describe('approval', () => {
		it('approves BOLD to the branch TroveManager when allowance is insufficient', async () => {
			mockReadContract.mockResolvedValueOnce(0n); // allowance

			const { getUrgentRedemptionSteps } =
				await import('#lib/transactions/flows/urgentRedemption.js');
			const steps = await getUrgentRedemptionSteps(baseRequest());

			expect(steps.map((s) => s.id)).toEqual(['approve', 'urgentRedemption']);

			await steps[0]!.execute();
			const approveCall = mockWriteContract.mock.calls[0]![1];
			expect(approveCall.functionName).toBe('approve');
			// Spender is the BRANCH TroveManager, not RedemptionHelper/CollateralRegistry
			expect(approveCall.args[0]).toBe('0xTroveManager1');
			expect(approveCall.args[1]).toBe(1000n * ONE);
		});

		it('skips approval when allowance is sufficient', async () => {
			mockReadContract.mockResolvedValueOnce(2000n * ONE);

			const { getUrgentRedemptionSteps } =
				await import('#lib/transactions/flows/urgentRedemption.js');
			const steps = await getUrgentRedemptionSteps(baseRequest());

			expect(steps.map((s) => s.id)).toEqual(['urgentRedemption']);
		});
	});

	describe('execution', () => {
		it('calls TroveManager.urgentRedemption with amount, trove ids, and floor', async () => {
			mockReadContract.mockResolvedValueOnce(2000n * ONE);

			const { getUrgentRedemptionSteps } =
				await import('#lib/transactions/flows/urgentRedemption.js');
			const steps = await getUrgentRedemptionSteps(baseRequest());
			const hash = await steps.find((s) => s.id === 'urgentRedemption')!.execute();

			expect(hash).toBe(MOCK_TX_HASH);
			const call = mockWriteContract.mock.calls.at(-1)![1];
			expect(call.address).toBe('0xTroveManager1');
			expect(call.functionName).toBe('urgentRedemption');
			expect(call.args).toEqual([1000n * ONE, TROVE_IDS, (99n * ONE) / 100n]);
		});
	});

	describe('guards', () => {
		it.each([
			['empty trove selection', { troveIds: [] as bigint[] }, /no troves selected/i],
			['zero amount', { boldAmount: 0n }, /nothing to redeem/i],
			['zero collateral floor', { minCollateral: 0n }, /preview unavailable/i]
		])('rejects on %s before any contract call', async (_label, overrides, message) => {
			const { getUrgentRedemptionSteps } =
				await import('#lib/transactions/flows/urgentRedemption.js');

			await expect(getUrgentRedemptionSteps(baseRequest(overrides))).rejects.toThrow(message);
			expect(mockReadContract).not.toHaveBeenCalled();
			expect(mockWriteContract).not.toHaveBeenCalled();
		});
	});

	describe('fetchRedeemableTroves', () => {
		it('reads MultiTroveGetter and maps redeemable troves', async () => {
			mockReadContract.mockResolvedValueOnce([
				{ id: 1n, entireDebt: 1000n * ONE, entireColl: ONE, annualInterestRate: 5n * 10n ** 16n },
				{ id: 2n, entireDebt: 0n, entireColl: ONE, annualInterestRate: 0n }, // zombie
				{ id: 3n, entireDebt: 500n * ONE, entireColl: 2n * ONE, annualInterestRate: 10n ** 16n }
			]);

			const { fetchRedeemableTroves } = await import('#lib/transactions/urgentRedemption.js');
			const troves = await fetchRedeemableTroves(1);

			const call = mockReadContract.mock.calls[0]![1];
			expect(call.address).toBe('0xMultiTroveGetter');
			expect(call.functionName).toBe('getMultipleSortedTroves');
			expect(call.args).toEqual([1n, -1n, 200n]);

			// Zero-debt troves are filtered out; fields are mapped
			expect(troves).toEqual([
				{ troveId: 1n, debt: 1000n * ONE, coll: ONE, interestRate: 5n * 10n ** 16n },
				{ troveId: 3n, debt: 500n * ONE, coll: 2n * ONE, interestRate: 10n ** 16n }
			]);
		});

		it('honors a custom trove cap', async () => {
			mockReadContract.mockResolvedValueOnce([]);

			const { fetchRedeemableTroves } = await import('#lib/transactions/urgentRedemption.js');
			await fetchRedeemableTroves(0, 50);

			expect(mockReadContract.mock.calls[0]![1].args).toEqual([0n, -1n, 50n]);
		});
	});
});

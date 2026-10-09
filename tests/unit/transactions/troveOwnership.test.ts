import { describe, it, expect, beforeEach, vi, afterEach } from 'vitest';
import type { BranchId } from '#lib/types/index.js';

const OWNER = '0x1111111111111111111111111111111111111111' as const;
const STRANGER = '0x2222222222222222222222222222222222222222' as const;
const TROVE_ID = '12345';

let mockReadContract: ReturnType<typeof vi.fn>;

/**
 * Answer every read a flow makes while building steps. `ownerOf` is the one
 * under test; the rest are permissive so a flow reaches (or fails at) the
 * ownership check rather than something incidental.
 */
function stubReads(owner: string) {
	mockReadContract.mockImplementation(
		(_config: unknown, { functionName }: { functionName: string }) => {
			switch (functionName) {
				case 'ownerOf':
					return Promise.resolve(owner);
				case 'getLatestTroveData':
					return Promise.resolve({
						entireDebt: 1000n * 10n ** 18n,
						entireColl: 10n ** 18n,
						redistBoldDebtGain: 0n,
						redistCollGain: 0n,
						accruedInterest: 0n,
						recordedDebt: 1000n * 10n ** 18n,
						annualInterestRate: 55n * 10n ** 15n,
						weightedRecordedDebt: 0n,
						accruedBatchManagementFee: 0n,
						lastInterestRateAdjTime: 0n
					});
				case 'getTroveStatus':
					return Promise.resolve(1n);
				default:
					return Promise.resolve(0n);
			}
		}
	);
}

describe('trove ownership', () => {
	beforeEach(() => {
		vi.clearAllMocks();
		vi.resetModules();

		mockReadContract = vi.fn();

		vi.doMock('@wagmi/core', () => ({
			readContract: mockReadContract,
			writeContract: vi.fn(),
			waitForTransactionReceipt: vi.fn()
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
			})),
			getBranch: vi.fn(() => ({ contracts: {}, symbol: 'ETH' }))
		}));
	});

	afterEach(() => {
		vi.doUnmock('@wagmi/core');
		vi.doUnmock('#lib/web3/index.js');
	});

	describe('assertTroveOwner', () => {
		it('resolves when the signer owns the trove', async () => {
			stubReads(OWNER);
			const { assertTroveOwner } = await import('#lib/transactions/troveData.js');

			await expect(assertTroveOwner(0, BigInt(TROVE_ID), OWNER)).resolves.toBeUndefined();
		});

		it('ignores address casing', async () => {
			stubReads(OWNER.toUpperCase().replace('0X', '0x'));
			const { assertTroveOwner } = await import('#lib/transactions/troveData.js');

			await expect(assertTroveOwner(0, BigInt(TROVE_ID), OWNER)).resolves.toBeUndefined();
		});

		it('throws when the trove belongs to someone else', async () => {
			stubReads(STRANGER);
			const { assertTroveOwner, TROVE_NOT_OWNED_MESSAGE } = await import(
				'#lib/transactions/troveData.js'
			);

			await expect(assertTroveOwner(0, BigInt(TROVE_ID), OWNER)).rejects.toThrow(
				TROVE_NOT_OWNED_MESSAGE
			);
		});

		it('reads ownerOf from the branch TroveNFT', async () => {
			stubReads(OWNER);
			const { assertTroveOwner } = await import('#lib/transactions/troveData.js');

			await assertTroveOwner(1 as BranchId, BigInt(TROVE_ID), OWNER);

			expect(mockReadContract).toHaveBeenCalledWith(
				expect.anything(),
				expect.objectContaining({
					address: '0xTroveNFT1',
					functionName: 'ownerOf',
					args: [BigInt(TROVE_ID)]
				})
			);
		});
	});

	// Every flow that takes a caller-supplied troveId must refuse to build steps
	// for a trove the signer does not own: BorrowerOperations lets any caller add
	// collateral or repay a trove whose addManager is unset, so a stale trove on
	// screen would otherwise produce a transaction that succeeds against someone
	// else's position.
	describe('flows refuse a trove the signer does not own', () => {
		const base = { account: OWNER, branchId: 0 as BranchId, troveId: TROVE_ID };

		const cases: { name: string; run: () => Promise<unknown> }[] = [
			{
				name: 'adjustTrove',
				run: async () => {
					const { getAdjustTroveSteps } = await import('#lib/transactions/flows/adjustTrove.js');
					return getAdjustTroveSteps({
						...base,
						flowId: 'adjustTrove',
						collateralChange: 10n ** 18n,
						debtChange: 0n,
						maxUpfrontFee: 0n
					});
				}
			},
			{
				name: 'closeTrove',
				run: async () => {
					const { getCloseTroveSteps } = await import('#lib/transactions/flows/closeTrove.js');
					return getCloseTroveSteps({ ...base, flowId: 'closeTrove' });
				}
			},
			{
				name: 'adjustInterestRate',
				run: async () => {
					const { getAdjustInterestRateSteps } = await import(
						'#lib/transactions/flows/adjustRate.js'
					);
					return getAdjustInterestRateSteps({
						...base,
						flowId: 'adjustInterestRate',
						newInterestRate: 60n * 10n ** 15n
					});
				}
			},
			{
				name: 'setBatchManager',
				run: async () => {
					const { getSetBatchManagerSteps } = await import(
						'#lib/transactions/flows/batchDelegation.js'
					);
					return getSetBatchManagerSteps({
						...base,
						flowId: 'setBatchManager',
						batchManager: STRANGER,
						minInterestRate: 10n ** 16n,
						maxInterestRate: 10n ** 17n,
						minInterestRateChangePeriod: 0n
					});
				}
			},
			{
				name: 'switchBatchManager',
				run: async () => {
					const { getSwitchBatchManagerSteps } = await import(
						'#lib/transactions/flows/batchDelegation.js'
					);
					return getSwitchBatchManagerSteps({
						...base,
						flowId: 'switchBatchManager',
						newBatchManager: STRANGER,
						currentInterestRate: 55n * 10n ** 15n,
						newInterestRate: 60n * 10n ** 15n
					});
				}
			},
			{
				name: 'removeFromBatch',
				run: async () => {
					const { getRemoveFromBatchSteps } = await import(
						'#lib/transactions/flows/batchDelegation.js'
					);
					return getRemoveFromBatchSteps({
						...base,
						flowId: 'removeFromBatch',
						newInterestRate: 60n * 10n ** 15n
					});
				}
			},
			{
				name: 'updateLeverage',
				run: async () => {
					const { getUpdateLeverageSteps } = await import('#lib/transactions/flows/leverage.js');
					return getUpdateLeverageSteps({
						...base,
						flowId: 'updateLeverage',
						direction: 'up',
						flashLoanAmount: 10n ** 18n,
						boldAmount: 10n ** 18n,
						maxUpfrontFee: 0n
					});
				}
			},
			{
				name: 'closeLeverage',
				run: async () => {
					const { getCloseLeverageSteps } = await import('#lib/transactions/flows/leverage.js');
					return getCloseLeverageSteps({
						...base,
						flowId: 'closeLeverage',
						flashLoanAmount: 10n ** 18n,
						minCollateralAmount: 0n
					});
				}
			}
		];

		for (const { name, run } of cases) {
			it(`${name} rejects`, async () => {
				stubReads(STRANGER);
				const { TROVE_NOT_OWNED_MESSAGE } = await import('#lib/transactions/troveData.js');

				await expect(run()).rejects.toThrow(TROVE_NOT_OWNED_MESSAGE);
			});
		}
	});

	describe('describeFlowStartError', () => {
		it('explains an ownership mismatch instead of wrapping it', async () => {
			const { describeFlowStartError } = await import('#lib/transactions/startError.js');
			const { TROVE_NOT_OWNED_MESSAGE } = await import('#lib/transactions/troveData.js');

			const message = describeFlowStartError(new Error(TROVE_NOT_OWNED_MESSAGE));

			expect(message).toContain('different account');
			expect(message).not.toContain('Could not prepare');
		});
	});
});

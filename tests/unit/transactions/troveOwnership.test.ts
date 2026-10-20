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

		vi.doMock('#lib/internals/web3/index.js', () => ({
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
		vi.doUnmock('#lib/internals/web3/index.js');
	});

	describe('assertTroveOwner', () => {
		it('resolves when the signer owns the trove', async () => {
			stubReads(OWNER);
			const { assertTroveOwner } = await import('#lib/internals/troves/troveData.js');

			await expect(assertTroveOwner(0, BigInt(TROVE_ID), OWNER)).resolves.toBeUndefined();
		});

		it('ignores address casing', async () => {
			stubReads(OWNER.toUpperCase().replace('0X', '0x'));
			const { assertTroveOwner } = await import('#lib/internals/troves/troveData.js');

			await expect(assertTroveOwner(0, BigInt(TROVE_ID), OWNER)).resolves.toBeUndefined();
		});

		it('throws when the trove belongs to someone else', async () => {
			stubReads(STRANGER);
			const { assertTroveOwner, TROVE_NOT_OWNED_MESSAGE } =
				await import('#lib/internals/troves/troveData.js');

			await expect(assertTroveOwner(0, BigInt(TROVE_ID), OWNER)).rejects.toThrow(
				TROVE_NOT_OWNED_MESSAGE
			);
		});

		it('reads ownerOf from the branch TroveNFT', async () => {
			stubReads(OWNER);
			const { assertTroveOwner } = await import('#lib/internals/troves/troveData.js');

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
					const { adjustTroveFlow } = await import('#lib/transactions/flows/adjustTrove.js');
					return adjustTroveFlow.getSteps({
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
					const { closeTroveFlow } = await import('#lib/transactions/flows/closeTrove.js');
					return closeTroveFlow.getSteps({ ...base, flowId: 'closeTrove' });
				}
			},
			{
				name: 'adjustInterestRate',
				run: async () => {
					const { adjustInterestRateFlow } = await import('#lib/transactions/flows/adjustRate.js');
					return adjustInterestRateFlow.getSteps({
						...base,
						flowId: 'adjustInterestRate',
						newInterestRate: 60n * 10n ** 15n
					});
				}
			},
			{
				name: 'setBatchManager',
				run: async () => {
					const { setBatchManagerFlow } =
						await import('#lib/transactions/flows/batchDelegation.js');
					return setBatchManagerFlow.getSteps({
						...base,
						flowId: 'setBatchManager',
						batchManager: STRANGER
					});
				}
			},
			{
				name: 'switchBatchManager',
				run: async () => {
					const { switchBatchManagerFlow } =
						await import('#lib/transactions/flows/batchDelegation.js');
					return switchBatchManagerFlow.getSteps({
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
					const { removeFromBatchFlow } =
						await import('#lib/transactions/flows/batchDelegation.js');
					return removeFromBatchFlow.getSteps({
						...base,
						flowId: 'removeFromBatch',
						newInterestRate: 60n * 10n ** 15n
					});
				}
			},
			{
				name: 'updateLeverage',
				run: async () => {
					const { updateLeverageFlow } = await import('#lib/transactions/flows/leverage.js');
					return updateLeverageFlow.getSteps({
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
					const { closeLeverageFlow } = await import('#lib/transactions/flows/leverage.js');
					return closeLeverageFlow.getSteps({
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
				const { TROVE_NOT_OWNED_MESSAGE } = await import('#lib/internals/troves/troveData.js');

				await expect(run()).rejects.toThrow(TROVE_NOT_OWNED_MESSAGE);
			});
		}
	});

	describe('defineFlow with ownTrove', () => {
		const steps = [{ id: 'close', label: 'Close', execute: vi.fn() }];
		const getSteps = vi.fn(async () => steps);
		const spec = {
			title: 'Close',
			invalidates: [],
			getSteps,
			getSuccessMessage: () => 'Closed',
			getBackLink: () => ({ path: '/' as const, label: 'Back' })
		};
		const close = {
			flowId: 'closeTrove' as const,
			account: OWNER,
			branchId: 1 as BranchId,
			troveId: TROVE_ID
		};

		beforeEach(() => getSteps.mockClear());

		it("builds the steps, from the request it was given, for the signer's trove", async () => {
			stubReads(OWNER);
			const { defineFlow } = await import('#lib/transactions/defineFlow.js');
			const flow = defineFlow({ ...spec, ownTrove: true });

			await expect(flow.getSteps(close)).resolves.toBe(steps);

			expect(getSteps).toHaveBeenCalledWith(close);
		});

		it("reads the owner of the request's trove from its branch", async () => {
			stubReads(OWNER);
			const { defineFlow } = await import('#lib/transactions/defineFlow.js');

			await defineFlow({ ...spec, ownTrove: true }).getSteps(close);

			expect(mockReadContract).toHaveBeenCalledWith(
				expect.anything(),
				expect.objectContaining({
					address: '0xTroveNFT1',
					functionName: 'ownerOf',
					args: [BigInt(TROVE_ID)]
				})
			);
		});

		it("builds nothing for another account's trove", async () => {
			stubReads(STRANGER);
			const { defineFlow } = await import('#lib/transactions/defineFlow.js');
			const { TROVE_NOT_OWNED_MESSAGE } = await import('#lib/internals/troves/troveData.js');

			await expect(defineFlow({ ...spec, ownTrove: true }).getSteps(close)).rejects.toThrow(
				TROVE_NOT_OWNED_MESSAGE
			);

			expect(getSteps).not.toHaveBeenCalled();
		});

		it('reads no owner for a flow that names no trove', async () => {
			stubReads(STRANGER);
			const { defineFlow } = await import('#lib/transactions/defineFlow.js');
			const claim = { flowId: 'earnClaim' as const, account: OWNER, branchId: 0 as BranchId };

			await expect(defineFlow({ ...spec, getSteps }).getSteps(claim)).resolves.toBe(steps);

			expect(mockReadContract).not.toHaveBeenCalled();
		});
	});

	describe('describeFlowStartError', () => {
		it('explains an ownership mismatch instead of wrapping it', async () => {
			const { describeFlowStartError } = await import('#lib/transactions/startError.js');
			const { TROVE_NOT_OWNED_MESSAGE } = await import('#lib/internals/troves/troveData.js');

			const message = describeFlowStartError(new Error(TROVE_NOT_OWNED_MESSAGE));

			expect(message).toContain('different account');
			expect(message).not.toContain('Could not prepare');
		});
	});
});

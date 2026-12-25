import { describe, it, expect, beforeEach, vi, afterEach } from 'vitest';
import type { BranchId } from '#lib/types/index.js';
import { testClient } from 'web3state-svelte/testing/stand-ins';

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
			writeContract: vi.fn()
		}));
		vi.doMock('viem/actions', async (importOriginal) => ({
			...(await importOriginal<typeof import('viem/actions')>()),
			waitForTransactionReceipt: vi.fn(),
			getBlockNumber: async () => 1n,
			getBlock: async () => ({
				number: 1n,
				hash: '0x0000000000000000000000000000000000000000000000000000000000000001'
			}),
			readContract: mockReadContract
		}));

		vi.doMock('#lib/internals/web3/index.js', () => ({
			CHAIN_CONFIG: { id: 1, name: 'Ethereum' },
			wagmiConfig: { chains: [], getClient: () => testClient },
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
					const { adjustTroveRecipe } = await import('#lib/internals/recipes/adjustTrove.js');
					return adjustTroveRecipe.getSteps({
						...base,
						recipeId: 'adjustTrove',
						collateralChange: 10n ** 18n,
						debtChange: 0n,
						maxUpfrontFee: 0n
					});
				}
			},
			{
				name: 'closeTrove',
				run: async () => {
					const { closeTroveRecipe } = await import('#lib/internals/recipes/closeTrove.js');
					return closeTroveRecipe.getSteps({ ...base, recipeId: 'closeTrove' });
				}
			},
			{
				name: 'adjustInterestRate',
				run: async () => {
					const { adjustInterestRateRecipe } = await import('#lib/internals/recipes/adjustRate.js');
					return adjustInterestRateRecipe.getSteps({
						...base,
						recipeId: 'adjustInterestRate',
						newInterestRate: 60n * 10n ** 15n,
						shownFee: 0n
					});
				}
			},
			{
				name: 'setBatchManager',
				run: async () => {
					const { setBatchManagerRecipe } =
						await import('#lib/internals/recipes/batchDelegation.js');
					return setBatchManagerRecipe.getSteps({
						...base,
						recipeId: 'setBatchManager',
						batchManager: STRANGER,
						shownFee: 0n
					});
				}
			},
			{
				name: 'switchBatchManager',
				run: async () => {
					const { switchBatchManagerRecipe } =
						await import('#lib/internals/recipes/batchDelegation.js');
					return switchBatchManagerRecipe.getSteps({
						...base,
						recipeId: 'switchBatchManager',
						newBatchManager: STRANGER,
						currentInterestRate: 55n * 10n ** 15n,
						newInterestRate: 60n * 10n ** 15n,
						shownFee: 0n
					});
				}
			},
			{
				name: 'removeFromBatch',
				run: async () => {
					const { removeFromBatchRecipe } =
						await import('#lib/internals/recipes/batchDelegation.js');
					return removeFromBatchRecipe.getSteps({
						...base,
						recipeId: 'removeFromBatch',
						newInterestRate: 60n * 10n ** 15n,
						shownFee: 0n
					});
				}
			},
			{
				name: 'updateLeverage',
				run: async () => {
					const { updateLeverageRecipe } = await import('#lib/internals/recipes/leverage.js');
					return updateLeverageRecipe.getSteps({
						...base,
						recipeId: 'updateLeverage',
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
					const { closeLeverageRecipe } = await import('#lib/internals/recipes/leverage.js');
					return closeLeverageRecipe.getSteps({
						...base,
						recipeId: 'closeLeverage',
						flashLoanAmount: 10n ** 18n,
						boldAmount: 2000n * 10n ** 18n,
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

	describe('defineRecipe with ownTrove', () => {
		const steps = [{ id: 'close', label: 'Close', send: vi.fn() }];
		const getSteps = vi.fn(async () => steps);
		const spec = {
			title: 'Close',
			invalidates: [],
			getSteps,
			getSuccessMessage: () => 'Closed',
			getBackLink: () => ({ path: '/' as const, label: 'Back' })
		};
		const close = {
			recipeId: 'closeTrove' as const,
			account: OWNER,
			branchId: 1 as BranchId,
			troveId: TROVE_ID
		};

		beforeEach(() => getSteps.mockClear());

		it("builds the steps, from the request it was given, for the signer's trove", async () => {
			stubReads(OWNER);
			const { defineRecipe } = await import('#lib/internals/recipes/defineRecipe.js');
			const flow = defineRecipe({ ...spec, ownTrove: true });

			await expect(flow.getSteps(close)).resolves.toBe(steps);

			expect(getSteps).toHaveBeenCalledWith(close);
		});

		it("reads the owner of the request's trove from its branch", async () => {
			stubReads(OWNER);
			const { defineRecipe } = await import('#lib/internals/recipes/defineRecipe.js');

			await defineRecipe({ ...spec, ownTrove: true }).getSteps(close);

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
			const { defineRecipe } = await import('#lib/internals/recipes/defineRecipe.js');
			const { TROVE_NOT_OWNED_MESSAGE } = await import('#lib/internals/troves/troveData.js');

			await expect(defineRecipe({ ...spec, ownTrove: true }).getSteps(close)).rejects.toThrow(
				TROVE_NOT_OWNED_MESSAGE
			);

			expect(getSteps).not.toHaveBeenCalled();
		});

		it('reads no owner for a flow that names no trove', async () => {
			stubReads(STRANGER);
			const { defineRecipe } = await import('#lib/internals/recipes/defineRecipe.js');
			const claim = { recipeId: 'earnClaim' as const, account: OWNER, branchId: 0 as BranchId };

			await expect(defineRecipe({ ...spec, getSteps }).getSteps(claim)).resolves.toBe(steps);

			expect(mockReadContract).not.toHaveBeenCalled();
		});
	});

	describe('describeFlowStartError', () => {
		it('explains an ownership mismatch instead of wrapping it', async () => {
			const { describeFlowStartError } = await import('#lib/internals/recipes/startError.js');
			const { TROVE_NOT_OWNED_MESSAGE } = await import('#lib/internals/troves/troveData.js');

			const message = describeFlowStartError(new Error(TROVE_NOT_OWNED_MESSAGE));

			expect(message).toContain('different account');
			expect(message).not.toContain('Could not prepare');
		});
	});
});

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { writeContract } from '@wagmi/core';
import type {
	OpenBorrowRequest,
	AdjustTroveRequest,
	CloseTroveRequest,
	EarnDepositRequest,
	EarnWithdrawRequest,
	EarnCompoundRequest,
	ClaimCollateralSurplusRequest
} from '#lib/transactions/types.js';
import type { BranchId } from '#lib/types/index.js';

// Mock wagmi
vi.mock('@wagmi/core', () => ({
	readContract: vi.fn(),
	writeContract: vi.fn().mockResolvedValue('0xmockhash' as `0x${string}`),
	// sendChecked simulates every write first; these pass it through
	simulateContract: vi.fn().mockResolvedValue({ result: undefined, request: {} }),
	getBlockNumber: vi.fn().mockResolvedValue(0n),
	waitForTransactionReceipt: vi.fn().mockResolvedValue({ status: 'success' })
}));

vi.mock('#lib/web3/index.js', () => ({
	CHAIN_CONFIG: { id: 1, name: 'Ethereum' },
	wagmiConfig: {},
	getBranch: (branchId: number) => ({ symbol: ['ETH', 'WSTETH', 'RETH'][branchId] }),
	getBranchContract: vi.fn((branchId: number, contractName: string) => ({
		address: `0x${contractName}${branchId}` as `0x${string}`,
		abi: []
	})),
	getProtocolContract: vi.fn((contractName: string) => ({
		address: `0x${contractName}` as `0x${string}`,
		abi: []
	}))
}));

// Import after mocks
import {
	getOpenBorrowFlowDefinition,
	getAdjustTroveFlowDefinition,
	getCloseTroveFlowDefinition,
	getEarnDepositFlowDefinition,
	getEarnWithdrawFlowDefinition,
	getEarnClaimFlowDefinition,
	getEarnCompoundFlowDefinition,
	getClaimCollateralSurplusFlowDefinition,
	getAdjustInterestRateFlowDefinition,
	getSetBatchManagerFlowDefinition,
	getSwitchBatchManagerFlowDefinition,
	getRemoveFromBatchFlowDefinition,
	getUpdateLeverageFlowDefinition,
	getCloseLeverageFlowDefinition
} from '#lib/transactions/flows/index.js';

describe('Transaction Flow Definitions', () => {
	describe('getOpenBorrowFlowDefinition', () => {
		const mockRequest: OpenBorrowRequest = {
			flowId: 'openBorrow',
			account: '0x1234567890123456789012345678901234567890',
			branchId: 0,
			collateralAmount: 1000000000000000000n,
			borrowAmount: 2000000000000000000000n,
			interestRate: 50000000000000000n,
			maxUpfrontFee: 115792089237316195423570985008687907853269984665640564039457584007913129639935n
		};

		it('returns flow definition with correct title', () => {
			const flowDef = getOpenBorrowFlowDefinition(mockRequest);
			expect(flowDef.title).toBe('Open Borrow Position');
		});

		it('returns correct success message for ETH branch', () => {
			const flowDef = getOpenBorrowFlowDefinition(mockRequest);
			expect(flowDef.getSuccessMessage()).toBe('Successfully opened a ETH borrow position');
		});

		it('returns correct success message for WSTETH branch', () => {
			const request = { ...mockRequest, branchId: 1 as const };
			const flowDef = getOpenBorrowFlowDefinition(request);
			expect(flowDef.getSuccessMessage()).toBe('Successfully opened a WSTETH borrow position');
		});

		it('returns correct success message for RETH branch', () => {
			const request = { ...mockRequest, branchId: 2 as const };
			const flowDef = getOpenBorrowFlowDefinition(request);
			expect(flowDef.getSuccessMessage()).toBe('Successfully opened a RETH borrow position');
		});

		it('returns correct back link', () => {
			const flowDef = getOpenBorrowFlowDefinition(mockRequest);
			const backLink = flowDef.getBackLink();
			expect(backLink.path).toBe('borrow/eth/');
			expect(backLink.label).toBe('Back to Borrow');
		});

		it('returns correct success link', () => {
			const flowDef = getOpenBorrowFlowDefinition(mockRequest);
			const successLink = flowDef.getSuccessLink();
			expect(successLink.path).toBe('/');
			expect(successLink.label).toBe('View Dashboard');
		});

		it('has getSteps function', () => {
			const flowDef = getOpenBorrowFlowDefinition(mockRequest);
			expect(typeof flowDef.getSteps).toBe('function');
		});
	});

	describe('getAdjustTroveFlowDefinition', () => {
		const mockRequest: AdjustTroveRequest = {
			flowId: 'adjustTrove',
			account: '0x1234567890123456789012345678901234567890',
			branchId: 0,
			troveId: '123',
			collateralChange: 500000000000000000n,
			debtChange: 1000000000000000000000n,
			maxUpfrontFee: 115792089237316195423570985008687907853269984665640564039457584007913129639935n
		};

		it('returns flow definition with correct title', () => {
			const flowDef = getAdjustTroveFlowDefinition(mockRequest);
			expect(flowDef.title).toBe('Adjust Position');
		});

		it('returns correct success message', () => {
			const flowDef = getAdjustTroveFlowDefinition(mockRequest);
			expect(flowDef.getSuccessMessage()).toBe('Successfully adjusted your ETH position');
		});

		it('returns correct back link', () => {
			const flowDef = getAdjustTroveFlowDefinition(mockRequest);
			expect(flowDef.getBackLink()).toEqual({
				path: 'loan/colldebt/',
				search: '?coll=0&trove=123',
				label: 'Back to Loan'
			});
		});

		it('has getSteps function', () => {
			const flowDef = getAdjustTroveFlowDefinition(mockRequest);
			expect(typeof flowDef.getSteps).toBe('function');
		});
	});

	describe('getCloseTroveFlowDefinition', () => {
		const mockRequest: CloseTroveRequest = {
			flowId: 'closeTrove',
			account: '0x1234567890123456789012345678901234567890',
			branchId: 1,
			troveId: '456'
		};

		it('returns flow definition with correct title', () => {
			const flowDef = getCloseTroveFlowDefinition(mockRequest);
			expect(flowDef.title).toBe('Close Position');
		});

		it('returns correct success message for WSTETH', () => {
			const flowDef = getCloseTroveFlowDefinition(mockRequest);
			expect(flowDef.getSuccessMessage()).toBe('Successfully closed your WSTETH position');
		});

		it('returns correct back link', () => {
			const flowDef = getCloseTroveFlowDefinition(mockRequest);
			expect(flowDef.getBackLink()).toEqual({
				path: 'loan/close/',
				search: '?coll=1&trove=456',
				label: 'Back to Loan'
			});
		});

		it('has getSteps function', () => {
			const flowDef = getCloseTroveFlowDefinition(mockRequest);
			expect(typeof flowDef.getSteps).toBe('function');
		});
	});

	describe('getEarnDepositFlowDefinition', () => {
		const mockRequest: EarnDepositRequest = {
			flowId: 'earnDeposit',
			account: '0x1234567890123456789012345678901234567890',
			branchId: 0,
			amount: 5000000000000000000000n
		};

		it('returns flow definition with correct title', () => {
			const flowDef = getEarnDepositFlowDefinition(mockRequest);
			expect(flowDef.title).toBe('Deposit to Stability Pool');
		});

		it('returns correct success message', () => {
			const flowDef = getEarnDepositFlowDefinition(mockRequest);
			expect(flowDef.getSuccessMessage()).toBe('Successfully deposited BOLD to ETH Stability Pool');
		});

		it('returns correct back link', () => {
			const flowDef = getEarnDepositFlowDefinition(mockRequest);
			const backLink = flowDef.getBackLink();
			expect(backLink.path).toBe('earn/eth/');
		});

		it('has getSteps function', () => {
			const flowDef = getEarnDepositFlowDefinition(mockRequest);
			expect(typeof flowDef.getSteps).toBe('function');
		});
	});

	describe('getEarnWithdrawFlowDefinition', () => {
		const mockRequest: EarnWithdrawRequest = {
			flowId: 'earnWithdraw',
			account: '0x1234567890123456789012345678901234567890',
			branchId: 2,
			amount: 1000000000000000000000n,
			claimRewards: false
		};

		it('returns flow definition with correct title', () => {
			const flowDef = getEarnWithdrawFlowDefinition(mockRequest);
			expect(flowDef.title).toBe('Withdraw from Stability Pool');
		});

		it('returns correct success message for RETH', () => {
			const flowDef = getEarnWithdrawFlowDefinition(mockRequest);
			expect(flowDef.getSuccessMessage()).toBe(
				'Successfully withdrew BOLD from RETH Stability Pool'
			);
		});

		it('returns correct back link', () => {
			const flowDef = getEarnWithdrawFlowDefinition(mockRequest);
			const backLink = flowDef.getBackLink();
			expect(backLink.path).toBe('earn/reth/');
		});

		it('has getSteps function', () => {
			const flowDef = getEarnWithdrawFlowDefinition(mockRequest);
			expect(typeof flowDef.getSteps).toBe('function');
		});
	});

	describe('getEarnClaimFlowDefinition', () => {
		const mockRequest = {
			flowId: 'earnClaim' as const,
			account: '0x1234567890123456789012345678901234567890' as const,
			branchId: 0 as const
		};

		it('returns flow definition with correct title', () => {
			const flowDef = getEarnClaimFlowDefinition(mockRequest);
			expect(flowDef.title).toBe('Claim Stability Pool Rewards');
		});

		it('returns correct success message', () => {
			const flowDef = getEarnClaimFlowDefinition(mockRequest);
			expect(flowDef.getSuccessMessage()).toBe('Successfully claimed ETH rewards');
		});

		it('has getSteps function', () => {
			const flowDef = getEarnClaimFlowDefinition(mockRequest);
			expect(typeof flowDef.getSteps).toBe('function');
		});
	});

	describe('getEarnCompoundFlowDefinition', () => {
		const mockRequest: EarnCompoundRequest = {
			flowId: 'earnCompound',
			account: '0x1234567890123456789012345678901234567890',
			branchId: 0 as BranchId
		};

		it('returns flow definition with correct title', () => {
			const flowDef = getEarnCompoundFlowDefinition(mockRequest);
			expect(flowDef.title).toBe('Compound BOLD Rewards');
		});

		it('returns correct success message for ETH branch', () => {
			const flowDef = getEarnCompoundFlowDefinition(mockRequest);
			expect(flowDef.getSuccessMessage()).toBe(
				'Successfully compounded BOLD rewards in ETH Stability Pool'
			);
		});

		it('returns correct success message for WSTETH branch', () => {
			const request = { ...mockRequest, branchId: 1 as BranchId };
			const flowDef = getEarnCompoundFlowDefinition(request);
			expect(flowDef.getSuccessMessage()).toBe(
				'Successfully compounded BOLD rewards in WSTETH Stability Pool'
			);
		});

		it('returns correct success message for RETH branch', () => {
			const request = { ...mockRequest, branchId: 2 as BranchId };
			const flowDef = getEarnCompoundFlowDefinition(request);
			expect(flowDef.getSuccessMessage()).toBe(
				'Successfully compounded BOLD rewards in RETH Stability Pool'
			);
		});

		it('returns correct back link', () => {
			const flowDef = getEarnCompoundFlowDefinition(mockRequest);
			const backLink = flowDef.getBackLink();
			expect(backLink.path).toBe('earn/eth/');
			expect(backLink.label).toBe('Back to Earn');
		});

		it('returns correct success link', () => {
			const flowDef = getEarnCompoundFlowDefinition(mockRequest);
			const successLink = flowDef.getSuccessLink();
			expect(successLink.path).toBe('/');
			expect(successLink.label).toBe('View Dashboard');
		});

		it('has getSteps function', () => {
			const flowDef = getEarnCompoundFlowDefinition(mockRequest);
			expect(typeof flowDef.getSteps).toBe('function');
		});
	});

	describe('getClaimCollateralSurplusFlowDefinition', () => {
		const mockRequest: ClaimCollateralSurplusRequest = {
			flowId: 'claimCollateralSurplus',
			account: '0x1234567890123456789012345678901234567890',
			branchId: 0 as BranchId
		};

		it('returns flow definition with correct title', () => {
			const flowDef = getClaimCollateralSurplusFlowDefinition(mockRequest);
			expect(flowDef.title).toBe('Claim Collateral Surplus');
		});

		it('returns correct success message for ETH branch', () => {
			const flowDef = getClaimCollateralSurplusFlowDefinition(mockRequest);
			expect(flowDef.getSuccessMessage()).toBe('Successfully claimed your ETH surplus');
		});

		it('returns correct success message for WSTETH branch', () => {
			const request = { ...mockRequest, branchId: 1 as BranchId };
			const flowDef = getClaimCollateralSurplusFlowDefinition(request);
			expect(flowDef.getSuccessMessage()).toBe('Successfully claimed your WSTETH surplus');
		});

		it('returns correct success message for RETH branch', () => {
			const request = { ...mockRequest, branchId: 2 as BranchId };
			const flowDef = getClaimCollateralSurplusFlowDefinition(request);
			expect(flowDef.getSuccessMessage()).toBe('Successfully claimed your RETH surplus');
		});

		it('returns correct back link', () => {
			const flowDef = getClaimCollateralSurplusFlowDefinition(mockRequest);
			const backLink = flowDef.getBackLink();
			expect(backLink.path).toBe('account/');
			expect(backLink.label).toBe('Back to Account');
		});

		it('returns correct success link', () => {
			const flowDef = getClaimCollateralSurplusFlowDefinition(mockRequest);
			const successLink = flowDef.getSuccessLink();
			expect(successLink.path).toBe('account/');
			expect(successLink.label).toBe('View Account');
		});

		it('has getSteps function', () => {
			const flowDef = getClaimCollateralSurplusFlowDefinition(mockRequest);
			expect(typeof flowDef.getSteps).toBe('function');
		});
	});
});

describe('Transaction Flow Steps', () => {
	describe('OpenBorrow steps', () => {
		it('creates step for ETH without approval', async () => {
			const { getOpenBorrowSteps } = await import('#lib/transactions/flows/openBorrow.js');

			const request: OpenBorrowRequest = {
				flowId: 'openBorrow',
				account: '0x1234567890123456789012345678901234567890',
				branchId: 0, // ETH branch - no approval needed
				collateralAmount: 1000000000000000000n,
				borrowAmount: 2000000000000000000000n,
				interestRate: 50000000000000000n,
				maxUpfrontFee:
					115792089237316195423570985008687907853269984665640564039457584007913129639935n
			};

			const steps = await getOpenBorrowSteps(request);

			// ETH branch should only have openTrove step (no approval)
			expect(steps.length).toBeGreaterThanOrEqual(1);
			expect(steps[steps.length - 1].id).toBe('openTrove');
			expect(steps[steps.length - 1].label).toBe('Open Position');
		});
	});

	describe('EarnDeposit steps', () => {
		// provideToSP moves the BOLD with sendToPool, which checks no allowance,
		// so a deposit from an account that approved nothing is one transaction
		it('deposits to the branch stability pool with no approval', async () => {
			const { readContract } = await import('@wagmi/core');
			vi.mocked(readContract).mockResolvedValue(0n);
			const { getEarnDepositSteps } = await import('#lib/transactions/flows/earnDeposit.js');

			const request: EarnDepositRequest = {
				flowId: 'earnDeposit',
				account: '0x1234567890123456789012345678901234567890',
				branchId: 2,
				amount: 5000000000000000000000n
			};

			const steps = await getEarnDepositSteps(request);

			expect(steps.map((step) => step.id)).toEqual(['deposit']);
			expect(steps[0].label).toBe('Deposit to Stability Pool');

			vi.mocked(writeContract).mockClear();
			await steps[0].execute();
			expect(vi.mocked(writeContract).mock.calls[0][1]).toMatchObject({
				address: '0xStabilityPool2',
				functionName: 'provideToSP',
				account: request.account,
				args: [5000000000000000000000n, false]
			});
		});
	});

	describe('EarnWithdraw steps', () => {
		it('creates withdraw step', async () => {
			const { getEarnWithdrawSteps } = await import('#lib/transactions/flows/earnWithdraw.js');

			const request: EarnWithdrawRequest = {
				flowId: 'earnWithdraw',
				account: '0x1234567890123456789012345678901234567890',
				branchId: 0,
				amount: 1000000000000000000000n,
				claimRewards: false
			};

			const steps = await getEarnWithdrawSteps(request);

			expect(steps.length).toBe(1);
			expect(steps[0].id).toBe('withdraw');
			expect(steps[0].label).toBe('Withdraw from Stability Pool');
		});

		it('creates claim step when using getEarnClaimSteps', async () => {
			const { getEarnClaimSteps } = await import('#lib/transactions/flows/earnWithdraw.js');

			const request = {
				flowId: 'earnClaim' as const,
				account: '0x1234567890123456789012345678901234567890' as const,
				branchId: 0 as const
			};

			const steps = await getEarnClaimSteps(request);

			expect(steps.length).toBe(1);
			expect(steps[0].id).toBe('claim');
			expect(steps[0].label).toBe('Claim Rewards');
		});
	});

	describe('EarnCompound steps', () => {
		it('creates compound step', async () => {
			const { getEarnCompoundSteps } = await import('#lib/transactions/flows/earnWithdraw.js');

			const request: EarnCompoundRequest = {
				flowId: 'earnCompound',
				account: '0x1234567890123456789012345678901234567890',
				branchId: 0 as BranchId
			};

			const steps = await getEarnCompoundSteps(request);

			expect(steps.length).toBe(1);
			expect(steps[0].id).toBe('compound');
			expect(steps[0].label).toBe('Compound BOLD Rewards');
		});

		it('step has executable function', async () => {
			const { getEarnCompoundSteps } = await import('#lib/transactions/flows/earnWithdraw.js');

			const request: EarnCompoundRequest = {
				flowId: 'earnCompound',
				account: '0x1234567890123456789012345678901234567890',
				branchId: 1 as BranchId
			};

			const steps = await getEarnCompoundSteps(request);

			expect(typeof steps[0].execute).toBe('function');
		});
	});

	describe('ClaimCollateralSurplus steps', () => {
		it('creates claim surplus step', async () => {
			const { getClaimCollateralSurplusSteps } =
				await import('#lib/transactions/flows/claimCollateralSurplus.js');

			const request: ClaimCollateralSurplusRequest = {
				flowId: 'claimCollateralSurplus',
				account: '0x1234567890123456789012345678901234567890',
				branchId: 0 as BranchId
			};

			const steps = await getClaimCollateralSurplusSteps(request);

			expect(steps.length).toBe(1);
			expect(steps[0].id).toBe('claimCollateralSurplus');
			expect(steps[0].label).toBe('Claim Collateral');
		});

		it('step has executable function', async () => {
			const { getClaimCollateralSurplusSteps } =
				await import('#lib/transactions/flows/claimCollateralSurplus.js');

			const request: ClaimCollateralSurplusRequest = {
				flowId: 'claimCollateralSurplus',
				account: '0x1234567890123456789012345678901234567890',
				branchId: 2 as BranchId
			};

			const steps = await getClaimCollateralSurplusSteps(request);

			expect(typeof steps[0].execute).toBe('function');
		});

		it('claims via BorrowerOperations.claimCollateral(), not CollSurplusPool.claimColl', async () => {
			vi.mocked(writeContract).mockClear();
			const { getClaimCollateralSurplusSteps } =
				await import('#lib/transactions/flows/claimCollateralSurplus.js');

			const request: ClaimCollateralSurplusRequest = {
				flowId: 'claimCollateralSurplus',
				account: '0x1234567890123456789012345678901234567890',
				branchId: 0 as BranchId
			};

			const steps = await getClaimCollateralSurplusSteps(request);
			await steps[0].execute();

			// CollSurplusPool.claimColl is gated to BorrowerOperations, so the claim
			// must go through BorrowerOperations.claimCollateral() with no args.
			expect(writeContract).toHaveBeenCalledWith(
				expect.anything(),
				expect.objectContaining({
					address: '0xBorrowerOperations0',
					functionName: 'claimCollateral',
					args: []
				})
			);
		});

		it('works for all branch types', async () => {
			const { getClaimCollateralSurplusSteps } =
				await import('#lib/transactions/flows/claimCollateralSurplus.js');

			for (const branchId of [0, 1, 2] as BranchId[]) {
				const request: ClaimCollateralSurplusRequest = {
					flowId: 'claimCollateralSurplus',
					account: '0x1234567890123456789012345678901234567890',
					branchId
				};

				const steps = await getClaimCollateralSurplusSteps(request);
				expect(steps.length).toBe(1);
				expect(steps[0].id).toBe('claimCollateralSurplus');
			}
		});
	});

	describe('ClaimBribes steps (batched per initiative)', () => {
		const INIT_A = '0xaAaAaAaAaAaAaAaAaAaAaAaAaAaAaAaAaAaAaAaA' as const;
		const INIT_B = '0xBbBbBbBbBbBbBbBbBbBbBbBbBbBbBbBbBbBbBbBb' as const;
		const account = '0x1234567890123456789012345678901234567890' as const;

		it("batches one initiative's epochs into a single ascending claimBribes call", async () => {
			vi.mocked(writeContract).mockClear();
			const { getClaimBribesSteps } = await import('#lib/transactions/flows/governance.js');

			// Deliberately out of order to prove the sort.
			const steps = await getClaimBribesSteps({
				flowId: 'claimBribes',
				account,
				claims: [
					{
						initiative: INIT_A,
						epoch: 5n,
						prevLQTYAllocationEpoch: 4n,
						prevTotalLQTYAllocationEpoch: 4n
					},
					{
						initiative: INIT_A,
						epoch: 2n,
						prevLQTYAllocationEpoch: 1n,
						prevTotalLQTYAllocationEpoch: 1n
					}
				]
			});

			expect(steps).toHaveLength(1);
			await steps[0].execute();

			const call = vi.mocked(writeContract).mock.calls[0][1] as unknown as {
				functionName: string;
				address: string;
				args: [Array<{ epoch: bigint }>];
			};
			expect(call.functionName).toBe('claimBribes');
			expect(call.address).toBe(INIT_A);
			expect(call.args[0].map((c) => c.epoch)).toEqual([2n, 5n]); // sorted ascending
		});

		it('emits one step per distinct initiative', async () => {
			const { getClaimBribesSteps } = await import('#lib/transactions/flows/governance.js');

			const steps = await getClaimBribesSteps({
				flowId: 'claimBribes',
				account,
				claims: [
					{
						initiative: INIT_A,
						epoch: 2n,
						prevLQTYAllocationEpoch: 1n,
						prevTotalLQTYAllocationEpoch: 1n
					},
					{
						initiative: INIT_B,
						epoch: 3n,
						prevLQTYAllocationEpoch: 2n,
						prevTotalLQTYAllocationEpoch: 2n
					}
				]
			});

			expect(steps).toHaveLength(2);
			expect(steps.map((s) => s.id)).toEqual([`claimBribe-${INIT_A}`, `claimBribe-${INIT_B}`]);
		});
	});

	// These links were a bare 'loan/', and /loan without params showed the
	// account's first-listed loan: another one, or one already closed
	describe('loan flows link back to the same loan', () => {
		const loan = {
			account: '0x1234567890123456789012345678901234567890' as const,
			branchId: 2 as BranchId,
			troveId: '789'
		};
		const search = '?coll=2&trove=789';

		it.each([
			[
				'adjustInterestRate',
				() =>
					getAdjustInterestRateFlowDefinition({
						...loan,
						flowId: 'adjustInterestRate',
						newInterestRate: 1n
					}),
				'loan/rate/'
			],
			[
				'setBatchManager',
				() =>
					getSetBatchManagerFlowDefinition({
						...loan,
						flowId: 'setBatchManager',
						batchManager: '0x00000000000000000000000000000000000000b1',
						minInterestRate: 0n,
						maxInterestRate: 0n,
						minInterestRateChangePeriod: 0n
					}),
				'loan/rate/'
			],
			[
				'switchBatchManager',
				() =>
					getSwitchBatchManagerFlowDefinition({
						...loan,
						flowId: 'switchBatchManager',
						newBatchManager: '0x00000000000000000000000000000000000000b1',
						currentInterestRate: 1n,
						newInterestRate: 1n
					}),
				'loan/rate/'
			],
			[
				'removeFromBatch',
				() =>
					getRemoveFromBatchFlowDefinition({
						...loan,
						flowId: 'removeFromBatch',
						newInterestRate: 1n
					}),
				'loan/rate/'
			],
			[
				'updateLeverage',
				() =>
					getUpdateLeverageFlowDefinition({
						...loan,
						flowId: 'updateLeverage',
						direction: 'up',
						flashLoanAmount: 1n,
						boldAmount: 1n,
						maxUpfrontFee: 1n
					}),
				'loan/leverage/'
			],
			[
				'closeLeverage',
				() =>
					getCloseLeverageFlowDefinition({
						...loan,
						flowId: 'closeLeverage',
						flashLoanAmount: 1n,
						minCollateralAmount: 1n
					}),
				'loan/close/'
			]
		])('%s', (_name, definition, backPath) => {
			const flowDef = definition();
			expect(flowDef.getBackLink()).toMatchObject({ path: backPath, search });
			const successLink = flowDef.getSuccessLink();
			// A link into /loan always names the loan; the dashboard needs no params
			if (successLink.path.startsWith('loan/')) expect(successLink.search).toBe(search);
			else expect(successLink.path).toBe('/');
		});
	});
});

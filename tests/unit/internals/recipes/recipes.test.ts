import { describe, it, expect, vi, beforeAll } from 'vitest';
import { tellSending, write } from '../../../mocks/sending.js';
import { writeContract } from '@wagmi/core';
import type {
	OpenBorrowRequest,
	AdjustTroveRequest,
	CloseTroveRequest,
	EarnDepositRequest,
	EarnWithdrawRequest,
	EarnCompoundRequest,
	ClaimCollateralSurplusRequest,
	TxRequest
} from '#lib/internals/recipes/types.js';
import type { DefinedRecipe } from '#lib/internals/recipes/defineRecipe.js';
import type { BranchId } from '#lib/types/index.js';
import { contractAddress } from '../../../mocks/realAbis.js';

// Mock wagmi
vi.mock('viem/actions', async (importOriginal) => ({
	...(await importOriginal<typeof import('viem/actions')>()),
	waitForTransactionReceipt: vi.fn().mockResolvedValue({ status: 'success' })
}));
vi.mock('@wagmi/core', async () => {
	const { encodingWrite } = await import('../../../mocks/realAbis.js');
	return {
		readContract: vi.fn(),
		writeContract: vi.fn(encodingWrite(async () => '0xmockhash' as `0x${string}`)),
		// The layer simulates every write first; these pass it through
		simulateContract: vi.fn().mockResolvedValue({ result: undefined, request: {} }),
		getBlockNumber: vi.fn().mockResolvedValue(0n)
	};
});

vi.mock('#lib/internals/web3/index.js', async () => {
	const { placeholderContracts } = await import('../../../mocks/realAbis.js');
	return {
		CHAIN_CONFIG: { id: 1, name: 'Ethereum' },
		wagmiConfig: { getClient: () => ({}) },
		getBranch: (branchId: number) => ({ symbol: ['ETH', 'WSTETH', 'RETH'][branchId] }),
		...placeholderContracts()
	};
});

// Import after mocks
import {
	openBorrowRecipe,
	adjustTroveRecipe,
	closeTroveRecipe,
	earnDepositRecipe,
	earnWithdrawRecipe,
	earnClaimRecipe,
	earnClaimCollRecipe,
	earnCompoundRecipe,
	claimCollateralSurplusRecipe,
	adjustInterestRateRecipe,
	setBatchManagerRecipe,
	switchBatchManagerRecipe,
	removeFromBatchRecipe,
	updateLeverageRecipe,
	closeLeverageRecipe,
	allocateVotingPowerRecipe,
	claimBribesRecipe
} from '#lib/internals/recipes/index.js';
import { recipeTitle } from '#lib/internals/recipes/defineRecipe.js';

beforeAll(() => tellSending());

describe('Transaction Flow Definitions', () => {
	describe('openBorrowRecipe', () => {
		const mockRequest: OpenBorrowRequest = {
			recipeId: 'openBorrow',
			account: '0x1234567890123456789012345678901234567890',
			branchId: 0,
			collateralAmount: 1000000000000000000n,
			borrowAmount: 2000000000000000000000n,
			interestRate: 50000000000000000n,
			maxUpfrontFee: 115792089237316195423570985008687907853269984665640564039457584007913129639935n
		};

		it('returns correct success message for ETH branch', () => {
			expect(openBorrowRecipe.getSuccessMessage(mockRequest)).toBe(
				'Successfully opened a ETH borrow position'
			);
		});

		it('returns correct success message for WSTETH branch', () => {
			const request = { ...mockRequest, branchId: 1 as const };
			expect(openBorrowRecipe.getSuccessMessage(request)).toBe(
				'Successfully opened a WSTETH borrow position'
			);
		});

		it('returns correct success message for RETH branch', () => {
			const request = { ...mockRequest, branchId: 2 as const };
			expect(openBorrowRecipe.getSuccessMessage(request)).toBe(
				'Successfully opened a RETH borrow position'
			);
		});

		it('returns correct back link', () => {
			const backLink = openBorrowRecipe.getBackLink(mockRequest);
			expect(backLink.path).toBe('borrow/eth/');
			expect(backLink.label).toBe('Back to Borrow');
		});

		it('returns correct success link', () => {
			const successLink = openBorrowRecipe.getSuccessLink(mockRequest);
			expect(successLink.path).toBe('/');
			expect(successLink.label).toBe('View Dashboard');
		});
	});

	describe('adjustTroveRecipe', () => {
		const mockRequest: AdjustTroveRequest = {
			recipeId: 'adjustTrove',
			account: '0x1234567890123456789012345678901234567890',
			branchId: 0,
			troveId: '123',
			collateralChange: 500000000000000000n,
			debtChange: 1000000000000000000000n,
			maxUpfrontFee: 115792089237316195423570985008687907853269984665640564039457584007913129639935n
		};

		it('returns correct success message', () => {
			expect(adjustTroveRecipe.getSuccessMessage(mockRequest)).toBe(
				'Successfully adjusted your ETH position'
			);
		});

		it('returns correct back link', () => {
			expect(adjustTroveRecipe.getBackLink(mockRequest)).toEqual({
				path: 'loan/colldebt/',
				search: '?coll=0&trove=123',
				label: 'Back to Loan'
			});
		});
	});

	describe('closeTroveRecipe', () => {
		const mockRequest: CloseTroveRequest = {
			recipeId: 'closeTrove',
			account: '0x1234567890123456789012345678901234567890',
			branchId: 1,
			troveId: '456'
		};

		it('returns correct success message for WSTETH', () => {
			expect(closeTroveRecipe.getSuccessMessage(mockRequest)).toBe(
				'Successfully closed your WSTETH position'
			);
		});

		it('returns correct back link', () => {
			expect(closeTroveRecipe.getBackLink(mockRequest)).toEqual({
				path: 'loan/close/',
				search: '?coll=1&trove=456',
				label: 'Back to Loan'
			});
		});
	});

	describe('earnDepositRecipe', () => {
		const mockRequest: EarnDepositRequest = {
			recipeId: 'earnDeposit',
			account: '0x1234567890123456789012345678901234567890',
			branchId: 0,
			amount: 5000000000000000000000n
		};

		it('returns correct success message', () => {
			expect(earnDepositRecipe.getSuccessMessage(mockRequest)).toBe(
				'Successfully deposited BOLD to ETH Stability Pool'
			);
		});

		it('returns correct back link', () => {
			const backLink = earnDepositRecipe.getBackLink(mockRequest);
			expect(backLink.path).toBe('earn/eth/');
		});
	});

	describe('earnWithdrawRecipe', () => {
		const mockRequest: EarnWithdrawRequest = {
			recipeId: 'earnWithdraw',
			account: '0x1234567890123456789012345678901234567890',
			branchId: 2,
			amount: 1000000000000000000000n,
			claimRewards: false
		};

		it('returns correct success message for RETH', () => {
			expect(earnWithdrawRecipe.getSuccessMessage(mockRequest)).toBe(
				'Successfully withdrew BOLD from RETH Stability Pool'
			);
		});

		it('names the pool by its branch and the rewards by the token they are paid in', () => {
			const eth = { ...mockRequest, branchId: 0 as const };
			expect(earnWithdrawRecipe.getSuccessMessage(eth)).toBe(
				'Successfully withdrew BOLD from ETH Stability Pool'
			);
			expect(earnWithdrawRecipe.getSuccessMessage({ ...eth, claimRewards: true })).toBe(
				'Successfully withdrew BOLD and claimed WETH rewards'
			);
			expect(
				earnClaimCollRecipe.getSuccessMessage({
					recipeId: 'earnClaimColl',
					account: eth.account,
					branchId: 0
				})
			).toBe('Successfully claimed your stashed WETH');
		});

		it('returns correct back link', () => {
			const backLink = earnWithdrawRecipe.getBackLink(mockRequest);
			expect(backLink.path).toBe('earn/reth/');
		});
	});

	describe('earnClaimRecipe', () => {
		const mockRequest = {
			recipeId: 'earnClaim' as const,
			account: '0x1234567890123456789012345678901234567890' as const,
			branchId: 0 as const
		};

		// The ETH pool pays WETH, a token: the message said ETH
		it('names the token the pool pays its rewards in', () => {
			expect(earnClaimRecipe.getSuccessMessage(mockRequest)).toBe(
				'Successfully claimed WETH rewards'
			);
			expect(earnClaimRecipe.getSuccessMessage({ ...mockRequest, branchId: 2 })).toBe(
				'Successfully claimed RETH rewards'
			);
		});
	});

	describe('earnCompoundRecipe', () => {
		const mockRequest: EarnCompoundRequest = {
			recipeId: 'earnCompound',
			account: '0x1234567890123456789012345678901234567890',
			branchId: 0 as BranchId
		};

		it('returns correct success message for ETH branch', () => {
			expect(earnCompoundRecipe.getSuccessMessage(mockRequest)).toBe(
				'Successfully compounded BOLD rewards in ETH Stability Pool'
			);
		});

		it('returns correct success message for WSTETH branch', () => {
			const request = { ...mockRequest, branchId: 1 as BranchId };
			expect(earnCompoundRecipe.getSuccessMessage(request)).toBe(
				'Successfully compounded BOLD rewards in WSTETH Stability Pool'
			);
		});

		it('returns correct success message for RETH branch', () => {
			const request = { ...mockRequest, branchId: 2 as BranchId };
			expect(earnCompoundRecipe.getSuccessMessage(request)).toBe(
				'Successfully compounded BOLD rewards in RETH Stability Pool'
			);
		});

		it('returns correct back link', () => {
			const backLink = earnCompoundRecipe.getBackLink(mockRequest);
			expect(backLink.path).toBe('earn/eth/');
			expect(backLink.label).toBe('Back to Earn');
		});

		it('returns correct success link', () => {
			const successLink = earnCompoundRecipe.getSuccessLink(mockRequest);
			expect(successLink.path).toBe('/');
			expect(successLink.label).toBe('View Dashboard');
		});
	});

	describe('claimCollateralSurplusRecipe', () => {
		const mockRequest: ClaimCollateralSurplusRequest = {
			recipeId: 'claimCollateralSurplus',
			account: '0x1234567890123456789012345678901234567890',
			branchId: 0 as BranchId
		};

		// The surplus pool sends the branch's token, which is WETH on the ETH branch
		it('names the surplus WETH on the ETH branch, the token the claim pays', () => {
			expect(claimCollateralSurplusRecipe.getSuccessMessage(mockRequest)).toBe(
				'Successfully claimed your WETH surplus'
			);
		});

		it('returns correct success message for WSTETH branch', () => {
			const request = { ...mockRequest, branchId: 1 as BranchId };
			expect(claimCollateralSurplusRecipe.getSuccessMessage(request)).toBe(
				'Successfully claimed your WSTETH surplus'
			);
		});

		it('returns correct success message for RETH branch', () => {
			const request = { ...mockRequest, branchId: 2 as BranchId };
			expect(claimCollateralSurplusRecipe.getSuccessMessage(request)).toBe(
				'Successfully claimed your RETH surplus'
			);
		});

		it('returns correct back link', () => {
			const backLink = claimCollateralSurplusRecipe.getBackLink(mockRequest);
			expect(backLink.path).toBe('account/');
			expect(backLink.label).toBe('Back to Account');
		});

		it('returns correct success link', () => {
			const successLink = claimCollateralSurplusRecipe.getSuccessLink(mockRequest);
			expect(successLink.path).toBe('account/');
			expect(successLink.label).toBe('View Account');
		});
	});
});

describe('governance flow success messages', () => {
	const account = '0x1234567890123456789012345678901234567890' as const;
	const initiatives = [
		'0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
		'0xbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb'
	] as const;

	// A vote on nothing withdraws every vote, and a share left at 0 votes on
	// nothing: it was titled "Cast Votes", and the zeros counted as votes cast
	it.each([
		[[], 'Withdraw All Votes', 'Withdraw all votes', 'Successfully withdrew all your votes'],
		[[0n, 0n], 'Withdraw All Votes', 'Withdraw all votes', 'Successfully withdrew all your votes'],
		[[1n, 0n], 'Cast Votes', 'Cast votes', 'Successfully allocated votes to 1 initiative'],
		[[1n, 2n], 'Cast Votes', 'Cast votes', 'Successfully allocated votes to 2 initiatives']
	])('says what a vote of %s does, and did', async (amounts, title, label, message) => {
		const request = {
			recipeId: 'allocateVotingPower' as const,
			account,
			initiativesToReset: [],
			allocations: amounts.map((amount, index) => ({
				initiative: initiatives[index]!,
				vote: 'for' as const,
				amount
			}))
		};
		const steps = await allocateVotingPowerRecipe.getSteps(request);

		expect([
			recipeTitle(allocateVotingPowerRecipe, request),
			steps.map((step) => step.label),
			allocateVotingPowerRecipe.getSuccessMessage(request)
		]).toEqual([title, [label], message]);
	});

	// One claim per epoch of an initiative, by the initiatives' places in the list
	const bribes = (claimed: number[]) => {
		const request = {
			recipeId: 'claimBribes' as const,
			account,
			claims: claimed.map((i, epoch) => ({
				initiative: initiatives[i]!,
				epoch: BigInt(epoch + 1),
				prevLQTYAllocationEpoch: 0n,
				prevTotalLQTYAllocationEpoch: 0n
			}))
		};
		return claimBribesRecipe.getSuccessMessage(request);
	};

	it.each([
		[[0], 'Successfully claimed bribes from 1 initiative'],
		// Three epochs of one initiative are one claim, in one transaction
		[[0, 0, 0], 'Successfully claimed bribes from 1 initiative'],
		[[0, 1, 0], 'Successfully claimed bribes from 2 initiatives']
	])('says what claiming bribes of initiatives %j did', (claimed, message) => {
		expect(bribes(claimed)).toBe(message);
	});
});

describe('Transaction Flow Steps', () => {
	describe('OpenBorrow steps', () => {
		it('creates step for ETH without approval', async () => {
			const { getOpenBorrowSteps } = await import('#lib/internals/recipes/openBorrow.js');

			const request: OpenBorrowRequest = {
				recipeId: 'openBorrow',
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
			expect(steps[steps.length - 1]!.id).toBe('openTrove');
			expect(steps[steps.length - 1]!.label).toBe('Open Position');
		});
	});

	describe('EarnDeposit steps', () => {
		// provideToSP moves the BOLD with sendToPool, which checks no allowance,
		// so a deposit from an account that approved nothing is one transaction
		it('deposits to the branch stability pool with no approval', async () => {
			const { readContract } = await import('@wagmi/core');
			vi.mocked(readContract).mockResolvedValue(0n);
			const { getEarnDepositSteps } = await import('#lib/internals/recipes/earnDeposit.js');

			const request: EarnDepositRequest = {
				recipeId: 'earnDeposit',
				account: '0x1234567890123456789012345678901234567890',
				branchId: 2,
				amount: 5000000000000000000000n
			};

			const steps = await getEarnDepositSteps(request);

			expect(steps.map((step) => step.id)).toEqual(['deposit']);
			expect(steps[0]!.label).toBe('Deposit to Stability Pool');

			vi.mocked(writeContract).mockClear();
			await steps[0]!.send(write);
			expect(vi.mocked(writeContract).mock.calls[0]![1]).toMatchObject({
				address: contractAddress('StabilityPool', 2),
				functionName: 'provideToSP',
				account: request.account,
				args: [5000000000000000000000n, false]
			});
		});
	});

	describe('EarnWithdraw steps', () => {
		it('creates withdraw step', async () => {
			const { getEarnWithdrawSteps } = await import('#lib/internals/recipes/earnWithdraw.js');

			const request: EarnWithdrawRequest = {
				recipeId: 'earnWithdraw',
				account: '0x1234567890123456789012345678901234567890',
				branchId: 0,
				amount: 1000000000000000000000n,
				claimRewards: false
			};

			const steps = await getEarnWithdrawSteps(request);

			expect(steps.length).toBe(1);
			expect(steps[0]!.id).toBe('withdraw');
			expect(steps[0]!.label).toBe('Withdraw from Stability Pool');
		});

		it('creates claim step when using getEarnClaimSteps', async () => {
			const { getEarnClaimSteps } = await import('#lib/internals/recipes/earnWithdraw.js');

			const request = {
				recipeId: 'earnClaim' as const,
				account: '0x1234567890123456789012345678901234567890' as const,
				branchId: 0 as const
			};

			const steps = await getEarnClaimSteps(request);

			expect(steps.length).toBe(1);
			expect(steps[0]!.id).toBe('claim');
			expect(steps[0]!.label).toBe('Claim Rewards');
		});
	});

	describe('EarnCompound steps', () => {
		it('creates compound step', async () => {
			const { getEarnCompoundSteps } = await import('#lib/internals/recipes/earnWithdraw.js');

			const request: EarnCompoundRequest = {
				recipeId: 'earnCompound',
				account: '0x1234567890123456789012345678901234567890',
				branchId: 0 as BranchId
			};

			const steps = await getEarnCompoundSteps(request);

			expect(steps.length).toBe(1);
			expect(steps[0]!.id).toBe('compound');
			expect(steps[0]!.label).toBe('Compound BOLD Rewards');
		});
	});

	describe('ClaimCollateralSurplus steps', () => {
		it('creates claim surplus step', async () => {
			const { getClaimCollateralSurplusSteps } =
				await import('#lib/internals/recipes/claimCollateralSurplus.js');

			const request: ClaimCollateralSurplusRequest = {
				recipeId: 'claimCollateralSurplus',
				account: '0x1234567890123456789012345678901234567890',
				branchId: 0 as BranchId
			};

			const steps = await getClaimCollateralSurplusSteps(request);

			expect(steps.length).toBe(1);
			expect(steps[0]!.id).toBe('claimCollateralSurplus');
			expect(steps[0]!.label).toBe('Claim Collateral');
		});

		it('claims via BorrowerOperations.claimCollateral(), not CollSurplusPool.claimColl', async () => {
			vi.mocked(writeContract).mockClear();
			const { getClaimCollateralSurplusSteps } =
				await import('#lib/internals/recipes/claimCollateralSurplus.js');

			const request: ClaimCollateralSurplusRequest = {
				recipeId: 'claimCollateralSurplus',
				account: '0x1234567890123456789012345678901234567890',
				branchId: 0 as BranchId
			};

			const steps = await getClaimCollateralSurplusSteps(request);
			await steps[0]!.send(write);

			// CollSurplusPool.claimColl is gated to BorrowerOperations, so the claim
			// must go through BorrowerOperations.claimCollateral() with no args.
			expect(writeContract).toHaveBeenCalledWith(
				expect.anything(),
				expect.objectContaining({
					address: contractAddress('BorrowerOperations', 0),
					functionName: 'claimCollateral',
					args: []
				})
			);
		});

		it("claims from each branch's BorrowerOperations", async () => {
			const { getClaimCollateralSurplusSteps } =
				await import('#lib/internals/recipes/claimCollateralSurplus.js');

			for (const branchId of [0, 1, 2] as BranchId[]) {
				const request: ClaimCollateralSurplusRequest = {
					recipeId: 'claimCollateralSurplus',
					account: '0x1234567890123456789012345678901234567890',
					branchId
				};

				const steps = await getClaimCollateralSurplusSteps(request);
				expect(steps.map((step) => step.id)).toEqual(['claimCollateralSurplus']);

				vi.mocked(writeContract).mockClear();
				await steps[0]!.send(write);
				expect(vi.mocked(writeContract).mock.calls[0]![1]).toMatchObject({
					address: contractAddress('BorrowerOperations', branchId),
					functionName: 'claimCollateral'
				});
			}
		});
	});

	describe('ClaimBribes steps (batched per initiative)', () => {
		const INIT_A = '0xaAaAaAaAaAaAaAaAaAaAaAaAaAaAaAaAaAaAaAaA' as const;
		const INIT_B = '0xBbBbBbBbBbBbBbBbBbBbBbBbBbBbBbBbBbBbBbBb' as const;
		const account = '0x1234567890123456789012345678901234567890' as const;

		it("batches one initiative's epochs into a single ascending claimBribes call", async () => {
			vi.mocked(writeContract).mockClear();
			const { getClaimBribesSteps } = await import('#lib/internals/recipes/governance.js');

			// Deliberately out of order to prove the sort, and with the account's
			// predecessor and the total's apart, so that neither can stand in
			// for the other in the call
			const steps = await getClaimBribesSteps({
				recipeId: 'claimBribes',
				account,
				claims: [
					{
						initiative: INIT_A,
						epoch: 5n,
						prevLQTYAllocationEpoch: 4n,
						prevTotalLQTYAllocationEpoch: 3n
					},
					{
						initiative: INIT_A,
						epoch: 2n,
						prevLQTYAllocationEpoch: 1n,
						prevTotalLQTYAllocationEpoch: 2n
					}
				]
			});

			expect(steps).toHaveLength(1);
			await steps[0]!.send(write);

			const call = vi.mocked(writeContract).mock.calls[0]![1] as unknown as {
				functionName: string;
				address: string;
				args: [unknown[]];
			};
			expect(call.functionName).toBe('claimBribes');
			expect(call.address).toBe(INIT_A);
			// Sorted ascending, each epoch with its own two predecessors
			expect(call.args[0]).toEqual([
				{ epoch: 2n, prevLQTYAllocationEpoch: 1n, prevTotalLQTYAllocationEpoch: 2n },
				{ epoch: 5n, prevLQTYAllocationEpoch: 4n, prevTotalLQTYAllocationEpoch: 3n }
			]);
		});

		it('emits one step per distinct initiative', async () => {
			const { getClaimBribesSteps } = await import('#lib/internals/recipes/governance.js');

			const steps = await getClaimBribesSteps({
				recipeId: 'claimBribes',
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

			// Each bound to the scan its epochs come from
			expect(steps.map((s) => [s.id, s.drops?.includes('quotes') === true])).toEqual([
				[`claimBribe-${INIT_A}`, true],
				[`claimBribe-${INIT_B}`, true]
			]);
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

		const linksOf = <T extends TxRequest>(flow: DefinedRecipe<T>, request: T) => ({
			back: flow.getBackLink(request),
			success: flow.getSuccessLink(request)
		});
		const batchManager = '0x00000000000000000000000000000000000000b1' as const;

		it.each([
			[
				'adjustInterestRate',
				() =>
					linksOf(adjustInterestRateRecipe, {
						...loan,
						recipeId: 'adjustInterestRate',
						newInterestRate: 1n,
						shownFee: 0n
					}),
				'loan/rate/',
				'/'
			],
			[
				'setBatchManager',
				() =>
					linksOf(setBatchManagerRecipe, {
						...loan,
						recipeId: 'setBatchManager',
						batchManager,
						shownFee: 0n
					}),
				'loan/rate/',
				'loan/'
			],
			[
				'switchBatchManager',
				() =>
					linksOf(switchBatchManagerRecipe, {
						...loan,
						recipeId: 'switchBatchManager',
						newBatchManager: batchManager,
						currentInterestRate: 1n,
						newInterestRate: 1n,
						shownFee: 0n
					}),
				'loan/rate/',
				'loan/'
			],
			[
				'removeFromBatch',
				() =>
					linksOf(removeFromBatchRecipe, {
						...loan,
						recipeId: 'removeFromBatch',
						newInterestRate: 1n,
						shownFee: 0n
					}),
				'loan/rate/',
				'loan/'
			],
			[
				'updateLeverage',
				() =>
					linksOf(updateLeverageRecipe, {
						...loan,
						recipeId: 'updateLeverage',
						direction: 'up',
						flashLoanAmount: 1n,
						boldAmount: 1n,
						maxUpfrontFee: 1n
					}),
				'loan/leverage/',
				'/'
			],
			[
				'closeLeverage',
				() =>
					linksOf(closeLeverageRecipe, {
						...loan,
						recipeId: 'closeLeverage',
						flashLoanAmount: 1n,
						boldAmount: 1n,
						minCollateralAmount: 1n
					}),
				'loan/close/',
				'/'
			]
		])('%s', (_name, links, backPath, successPath) => {
			const { back, success } = links();
			expect(back).toMatchObject({ path: backPath, search });
			// A link into /loan names the loan; the dashboard needs no params
			expect(success.path).toBe(successPath);
			if (successPath !== '/') expect(success.search).toBe(search);
		});
	});
});

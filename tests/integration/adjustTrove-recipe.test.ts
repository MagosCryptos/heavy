import { describe, it, expect, beforeEach, vi, afterEach } from 'vitest';
import { tellSending, write } from '../mocks/sending.js';
import type { AdjustTroveRequest } from '#lib/internals/recipes/types.js';
import type { BranchId } from '#lib/types/index.js';
import { contractAddress, encodingWrite, placeholderContracts } from '../mocks/realAbis.js';

// Mock addresses
const MOCK_ACCOUNT = '0x1234567890123456789012345678901234567890' as const;
const MOCK_TX_HASH =
	'0xabcdef1234567890abcdef1234567890abcdef1234567890abcdef1234567890' as `0x${string}`;
const MOCK_TROVE_ID = '12345';

// Mock wagmi functions
let mockReadContract: ReturnType<typeof vi.fn>;
let mockWriteContract: ReturnType<typeof vi.fn>;
let mockIsZapperTroveReceiver: ReturnType<typeof vi.fn>;
let mockMayZapperPayIn: ReturnType<typeof vi.fn>;
let mockWaitForTransactionReceipt: ReturnType<typeof vi.fn>;

describe('AdjustTrove Flow Integration', () => {
	beforeEach(async () => {
		vi.clearAllMocks();
		vi.resetModules();

		// Reset mock functions
		mockReadContract = vi.fn();
		mockWriteContract = vi.fn().mockResolvedValue(MOCK_TX_HASH);
		mockIsZapperTroveReceiver = vi.fn().mockResolvedValue(true);
		mockMayZapperPayIn = vi.fn().mockResolvedValue(true);
		mockWaitForTransactionReceipt = vi.fn().mockResolvedValue({ status: 'success' });

		// Mock wagmi
		vi.doMock('#lib/internals/troves/troveData.js', async (importOriginal) => ({
			...(await importOriginal<typeof import('#lib/internals/troves/troveData.js')>()),
			// The ETH zapper is the managers and the receiver of the troves it opened
			isZapperTroveReceiver: mockIsZapperTroveReceiver,
			mayZapperPayIn: mockMayZapperPayIn
		}));

		vi.doMock('viem/actions', async (importOriginal) => ({
			...(await importOriginal<typeof import('viem/actions')>()),
			waitForTransactionReceipt: mockWaitForTransactionReceipt
		}));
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

		// Mock web3 module
		vi.doMock('#lib/internals/web3/index.js', () => ({
			CHAIN_CONFIG: { id: 1, name: 'Ethereum' },
			wagmiConfig: { getClient: () => ({}) },
			...placeholderContracts()
		}));
		await tellSending();
	});

	afterEach(() => {
		vi.resetModules();
	});

	describe('getAdjustTroveSteps', () => {
		describe('deposit collateral only', () => {
			const depositRequest: AdjustTroveRequest = {
				recipeId: 'adjustTrove',
				account: MOCK_ACCOUNT,
				branchId: 0,
				troveId: MOCK_TROVE_ID,
				collateralChange: 1000000000000000000n, // +1 ETH
				debtChange: 0n,
				maxUpfrontFee: 100000000000000000000n
			};

			it('returns single step for ETH deposit (no approval needed)', async () => {
				const { getAdjustTroveSteps } = await import('#lib/internals/recipes/adjustTrove.js');

				const steps = await getAdjustTroveSteps(depositRequest);

				expect(steps.length).toBe(1);
				expect(steps[0]!.id).toBe('adjustTrove');
				expect(steps[0]!.label).toBe('Deposit Collateral');
			});

			it('returns approval + adjust for WSTETH deposit when allowance insufficient', async () => {
				mockReadContract.mockResolvedValue(0n); // No allowance

				const { getAdjustTroveSteps } = await import('#lib/internals/recipes/adjustTrove.js');

				const wstethRequest = { ...depositRequest, branchId: 1 as BranchId };
				const steps = await getAdjustTroveSteps(wstethRequest);

				expect(steps.length).toBe(2);
				expect(steps[0]!.id).toBe('approveCollateral');
				expect(steps[0]!.label).toBe('Approve WSTETH');
				expect(steps[1]!.id).toBe('adjustTrove');
				expect(steps[1]!.label).toBe('Deposit Collateral');
			});

			it('approves exactly the deposit to BorrowerOperations, which pulls it', async () => {
				mockReadContract.mockResolvedValue(0n);
				const { getAdjustTroveSteps } = await import('#lib/internals/recipes/adjustTrove.js');

				const steps = await getAdjustTroveSteps({ ...depositRequest, branchId: 1 as BranchId });
				await steps[0]!.send(write);

				expect(mockReadContract).toHaveBeenCalledWith(
					expect.anything(),
					expect.objectContaining({
						address: contractAddress('CollToken', 1),
						functionName: 'allowance',
						args: [MOCK_ACCOUNT, contractAddress('BorrowerOperations', 1)]
					})
				);
				expect(mockWriteContract).toHaveBeenCalledWith(
					expect.anything(),
					expect.objectContaining({
						address: contractAddress('CollToken', 1),
						functionName: 'approve',
						args: [contractAddress('BorrowerOperations', 1), depositRequest.collateralChange]
					})
				);
			});

			it('skips approval for WSTETH when allowance sufficient', async () => {
				mockReadContract.mockResolvedValue(2000000000000000000n); // Sufficient

				const { getAdjustTroveSteps } = await import('#lib/internals/recipes/adjustTrove.js');

				const wstethRequest = { ...depositRequest, branchId: 1 as BranchId };
				const steps = await getAdjustTroveSteps(wstethRequest);

				expect(steps.length).toBe(1);
				expect(steps[0]!.id).toBe('adjustTrove');
			});
		});

		describe('withdraw collateral only', () => {
			const withdrawRequest: AdjustTroveRequest = {
				recipeId: 'adjustTrove',
				account: MOCK_ACCOUNT,
				branchId: 0,
				troveId: MOCK_TROVE_ID,
				collateralChange: -500000000000000000n, // -0.5 ETH
				debtChange: 0n,
				maxUpfrontFee: 100000000000000000000n
			};

			it('returns single step for withdrawal (no approvals needed)', async () => {
				const { getAdjustTroveSteps } = await import('#lib/internals/recipes/adjustTrove.js');

				const steps = await getAdjustTroveSteps(withdrawRequest);

				expect(steps.length).toBe(1);
				expect(steps[0]!.id).toBe('adjustTrove');
				expect(steps[0]!.label).toBe('Withdraw Collateral');
			});

			it('does not check collateral approval for withdrawal', async () => {
				const { getAdjustTroveSteps } = await import('#lib/internals/recipes/adjustTrove.js');

				// WSTETH withdrawal should not need approval
				const wstethRequest = { ...withdrawRequest, branchId: 1 as BranchId };
				const steps = await getAdjustTroveSteps(wstethRequest);

				expect(steps.length).toBe(1);
				expect(steps[0]!.id).toBe('adjustTrove');
				expect(mockReadContract).not.toHaveBeenCalled();
			});
		});

		describe('borrow more only', () => {
			const borrowRequest: AdjustTroveRequest = {
				recipeId: 'adjustTrove',
				account: MOCK_ACCOUNT,
				branchId: 0,
				troveId: MOCK_TROVE_ID,
				collateralChange: 0n,
				debtChange: 1000000000000000000000n, // +1000 BOLD
				maxUpfrontFee: 100000000000000000000n
			};

			it('returns single step for borrowing (no approvals needed)', async () => {
				const { getAdjustTroveSteps } = await import('#lib/internals/recipes/adjustTrove.js');

				const steps = await getAdjustTroveSteps(borrowRequest);

				expect(steps.length).toBe(1);
				expect(steps[0]!.id).toBe('adjustTrove');
				expect(steps[0]!.label).toBe('Borrow More');
			});
		});

		describe('repay debt only', () => {
			const repayRequest: AdjustTroveRequest = {
				recipeId: 'adjustTrove',
				account: MOCK_ACCOUNT,
				branchId: 0,
				troveId: MOCK_TROVE_ID,
				collateralChange: 0n,
				debtChange: -500000000000000000000n, // -500 BOLD
				maxUpfrontFee: 100000000000000000000n
			};

			// BorrowerOperations burns the repayment from the caller, so an
			// approval only costs the user a transaction. On the ETH branch a
			// repayment went through the zapper, which pulls the BOLD and so
			// took an approval first
			it.each([0, 1, 2] as const)(
				'repays on branch %i with no BOLD approval, straight to BorrowerOperations',
				async (branchId) => {
					mockReadContract.mockResolvedValue(0n); // No allowance anywhere

					const { getAdjustTroveSteps } = await import('#lib/internals/recipes/adjustTrove.js');

					const steps = await getAdjustTroveSteps({ ...repayRequest, branchId });

					expect(steps.map((step) => step.id)).toEqual(['adjustTrove']);
					expect(steps[0]!.label).toBe('Repay Debt');
					expect(mockReadContract).not.toHaveBeenCalledWith(
						expect.anything(),
						expect.objectContaining({ address: contractAddress('BoldToken') })
					);

					await steps[0]!.send(write);
					const call = mockWriteContract.mock.calls.at(-1)![1];
					expect(call.address).toBe(contractAddress('BorrowerOperations', branchId));
					expect(call.functionName).toBe('adjustTrove');
					// collChange, isCollIncrease, boldChange, isDebtIncrease
					expect(call.args.slice(1, 5)).toEqual([0n, false, 500000000000000000000n, false]);
					expect(call.value).toBeUndefined();
				}
			);
		});

		describe('combined operations', () => {
			it('handles deposit + borrow', async () => {
				const request: AdjustTroveRequest = {
					recipeId: 'adjustTrove',
					account: MOCK_ACCOUNT,
					branchId: 0,
					troveId: MOCK_TROVE_ID,
					collateralChange: 1000000000000000000n, // +1 ETH
					debtChange: 500000000000000000000n, // +500 BOLD
					maxUpfrontFee: 100000000000000000000n
				};

				const { getAdjustTroveSteps } = await import('#lib/internals/recipes/adjustTrove.js');

				const steps = await getAdjustTroveSteps(request);

				expect(steps.length).toBe(1);
				expect(steps[0]!.label).toBe('Deposit & Borrow');
			});

			it('approves only the collateral for an LST deposit + repay', async () => {
				mockReadContract.mockResolvedValue(0n);

				const request: AdjustTroveRequest = {
					recipeId: 'adjustTrove',
					account: MOCK_ACCOUNT,
					branchId: 1, // WSTETH
					troveId: MOCK_TROVE_ID,
					collateralChange: 1000000000000000000n, // +1 WSTETH
					debtChange: -500000000000000000000n, // -500 BOLD
					maxUpfrontFee: 100000000000000000000n
				};

				const { getAdjustTroveSteps } = await import('#lib/internals/recipes/adjustTrove.js');

				const steps = await getAdjustTroveSteps(request);

				expect(steps.length).toBe(2);
				expect(steps[0]!.id).toBe('approveCollateral');
				expect(steps[0]!.label).toBe('Approve WSTETH');
				expect(steps[1]!.id).toBe('adjustTrove');
				expect(steps[1]!.label).toBe('Deposit & Repay');
			});

			it('ETH deposit + repay approves BOLD to the WETH zapper, not BorrowerOperations', async () => {
				mockReadContract.mockResolvedValue(0n); // BOLD needs approval

				const request: AdjustTroveRequest = {
					recipeId: 'adjustTrove',
					account: MOCK_ACCOUNT,
					branchId: 0, // ETH -> routes through the WETH zapper when adding collateral
					troveId: MOCK_TROVE_ID,
					collateralChange: 1000000000000000000n, // +1 ETH
					debtChange: -500000000000000000000n, // -500 BOLD
					maxUpfrontFee: 100000000000000000000n
				};

				const { getAdjustTroveSteps } = await import('#lib/internals/recipes/adjustTrove.js');

				const steps = await getAdjustTroveSteps(request);

				// ETH branch: no collateral approval (ETH is sent as value), only BOLD.
				expect(steps.length).toBe(2);
				expect(steps[0]!.id).toBe('approveBold');
				expect(steps[1]!.id).toBe('adjustTrove');

				// The allowance check + approval spender must be the WETH zapper
				// (mock returns 0xLeverageWETHZapper0) because adjustTroveWithRawETH
				// pulls BOLD via transferFrom.
				expect(mockReadContract).toHaveBeenCalledWith(
					expect.anything(),
					expect.objectContaining({
						functionName: 'allowance',
						args: [MOCK_ACCOUNT, contractAddress('LeverageWETHZapper', 0)]
					})
				);

				await steps[0]!.send(write);
				expect(mockWriteContract).toHaveBeenCalledWith(
					expect.anything(),
					expect.objectContaining({
						functionName: 'approve',
						args: [contractAddress('LeverageWETHZapper', 0), 500000000000000000000n]
					})
				);
			});

			it('handles withdraw + borrow', async () => {
				const request: AdjustTroveRequest = {
					recipeId: 'adjustTrove',
					account: MOCK_ACCOUNT,
					branchId: 0,
					troveId: MOCK_TROVE_ID,
					collateralChange: -500000000000000000n, // -0.5 ETH
					debtChange: 1000000000000000000000n, // +1000 BOLD
					maxUpfrontFee: 100000000000000000000n
				};

				const { getAdjustTroveSteps } = await import('#lib/internals/recipes/adjustTrove.js');

				const steps = await getAdjustTroveSteps(request);

				expect(steps.length).toBe(1);
				expect(steps[0]!.label).toBe('Withdraw & Borrow');
			});

			it('handles withdraw + repay with BOLD approval', async () => {
				mockReadContract.mockResolvedValue(0n); // BOLD needs approval

				const request: AdjustTroveRequest = {
					recipeId: 'adjustTrove',
					account: MOCK_ACCOUNT,
					branchId: 0,
					troveId: MOCK_TROVE_ID,
					collateralChange: -500000000000000000n, // -0.5 ETH
					debtChange: -500000000000000000000n, // -500 BOLD
					maxUpfrontFee: 100000000000000000000n
				};

				const { getAdjustTroveSteps } = await import('#lib/internals/recipes/adjustTrove.js');

				const steps = await getAdjustTroveSteps(request);

				expect(steps.length).toBe(2);
				expect(steps[0]!.id).toBe('approveBold');
				expect(steps[1]!.id).toBe('adjustTrove');
				expect(steps[1]!.label).toBe('Withdraw & Repay');
			});
		});

		describe('step labels', () => {
			it('returns "Adjust Position" for zero changes', async () => {
				const request: AdjustTroveRequest = {
					recipeId: 'adjustTrove',
					account: MOCK_ACCOUNT,
					branchId: 0,
					troveId: MOCK_TROVE_ID,
					collateralChange: 0n,
					debtChange: 0n,
					maxUpfrontFee: 100000000000000000000n
				};

				const { getAdjustTroveSteps } = await import('#lib/internals/recipes/adjustTrove.js');

				const steps = await getAdjustTroveSteps(request);

				expect(steps[0]!.label).toBe('Adjust Position');
			});

			const labelTestCases = [
				{ collChange: 1n, debtChange: 0n, expected: 'Deposit Collateral' },
				{ collChange: -1n, debtChange: 0n, expected: 'Withdraw Collateral' },
				{ collChange: 0n, debtChange: 1n, expected: 'Borrow More' },
				{ collChange: 0n, debtChange: -1n, expected: 'Repay Debt' },
				{ collChange: 1n, debtChange: 1n, expected: 'Deposit & Borrow' },
				{ collChange: 1n, debtChange: -1n, expected: 'Deposit & Repay' },
				{ collChange: -1n, debtChange: 1n, expected: 'Withdraw & Borrow' },
				{ collChange: -1n, debtChange: -1n, expected: 'Withdraw & Repay' }
			];

			labelTestCases.forEach(({ collChange, debtChange, expected }) => {
				it(`returns "${expected}" for collChange=${collChange}, debtChange=${debtChange}`, async () => {
					// Mock sufficient allowance to skip approval steps
					mockReadContract.mockResolvedValue(1000000000000000000000n);

					const request: AdjustTroveRequest = {
						recipeId: 'adjustTrove',
						account: MOCK_ACCOUNT,
						branchId: 0,
						troveId: MOCK_TROVE_ID,
						collateralChange: collChange,
						debtChange: debtChange,
						maxUpfrontFee: 100000000000000000000n
					};

					const { getAdjustTroveSteps } = await import('#lib/internals/recipes/adjustTrove.js');

					const steps = await getAdjustTroveSteps(request);
					const adjustStep = steps.find((s) => s.id === 'adjustTrove');

					expect(adjustStep?.label).toBe(expected);
				});
			});
		});
	});

	describe('step execution', () => {
		describe('ETH branch with deposit', () => {
			const request: AdjustTroveRequest = {
				recipeId: 'adjustTrove',
				account: MOCK_ACCOUNT,
				branchId: 0,
				troveId: MOCK_TROVE_ID,
				collateralChange: 1000000000000000000n, // +1 ETH
				debtChange: 500000000000000000000n, // +500 BOLD
				maxUpfrontFee: 100000000000000000000n
			};

			it('uses Zapper for ETH deposit', async () => {
				const { getAdjustTroveSteps } = await import('#lib/internals/recipes/adjustTrove.js');

				const steps = await getAdjustTroveSteps(request);
				await steps[0]!.send(write);

				expect(mockWriteContract).toHaveBeenCalledWith(
					expect.anything(),
					expect.objectContaining({
						functionName: 'adjustTroveWithRawETH'
					})
				);
			});

			it('passes ETH value for deposit', async () => {
				const { getAdjustTroveSteps } = await import('#lib/internals/recipes/adjustTrove.js');

				const steps = await getAdjustTroveSteps(request);
				await steps[0]!.send(write);

				expect(mockWriteContract).toHaveBeenCalledWith(
					expect.anything(),
					expect.objectContaining({
						value: request.collateralChange
					})
				);
			});

			it('passes correct args to Zapper', async () => {
				const { getAdjustTroveSteps } = await import('#lib/internals/recipes/adjustTrove.js');

				const steps = await getAdjustTroveSteps(request);
				await steps[0]!.send(write);

				const call = mockWriteContract.mock.calls[0]![1];
				expect(call.args[0]).toBe(BigInt(MOCK_TROVE_ID)); // troveId
				expect(call.args[1]).toBe(request.collateralChange); // collChange
				expect(call.args[2]).toBe(true); // isCollIncrease
				expect(call.args[3]).toBe(request.debtChange); // debtChange
				expect(call.args[4]).toBe(true); // isDebtIncrease
				expect(call.args[5]).toBe(request.maxUpfrontFee); // maxUpfrontFee
			});
		});

		describe('ETH branch with withdrawal', () => {
			const request: AdjustTroveRequest = {
				recipeId: 'adjustTrove',
				account: MOCK_ACCOUNT,
				branchId: 0,
				troveId: MOCK_TROVE_ID,
				collateralChange: -500000000000000000n, // -0.5 ETH
				debtChange: 0n,
				maxUpfrontFee: 100000000000000000000n
			};

			it('withdraws ETH through the zapper so the user is paid in ETH, not WETH', async () => {
				// The ETH branch's collateral token IS WETH. A direct
				// BorrowerOperations withdrawal pays out WETH while the whole form
				// says ETH; only the zapper unwraps on the way out.
				const { getAdjustTroveSteps } = await import('#lib/internals/recipes/adjustTrove.js');

				const steps = await getAdjustTroveSteps(request);
				await steps[0]!.send(write);

				expect(mockWriteContract).toHaveBeenCalledWith(
					expect.anything(),
					expect.objectContaining({
						functionName: 'adjustTroveWithRawETH',
						address: contractAddress('LeverageWETHZapper', 0)
					})
				);
			});

			it('sends no ETH along with a withdrawal', async () => {
				const { getAdjustTroveSteps } = await import('#lib/internals/recipes/adjustTrove.js');

				const steps = await getAdjustTroveSteps(request);
				await steps[0]!.send(write);

				const call = mockWriteContract.mock.calls[0]![1];
				expect(call.value).toBe(0n);
			});

			it('passes absolute collateral change', async () => {
				const { getAdjustTroveSteps } = await import('#lib/internals/recipes/adjustTrove.js');

				const steps = await getAdjustTroveSteps(request);
				await steps[0]!.send(write);

				const call = mockWriteContract.mock.calls[0]![1];
				expect(call.args[1]).toBe(500000000000000000n); // Absolute value
				expect(call.args[2]).toBe(false); // isCollIncrease = false
			});
		});

		describe('ETH-branch trove the zapper is not the receiver of', () => {
			// A trove opened directly on BorrowerOperations (a Safe, a script)
			// has no receiver, and the zapper refuses to pay out from it
			const base: AdjustTroveRequest = {
				recipeId: 'adjustTrove',
				account: MOCK_ACCOUNT,
				branchId: 0,
				troveId: MOCK_TROVE_ID,
				collateralChange: 0n,
				debtChange: 0n,
				maxUpfrontFee: 100000000000000000000n
			};

			beforeEach(() => {
				mockIsZapperTroveReceiver.mockResolvedValue(false);
			});

			it('withdraws collateral from BorrowerOperations, paid as WETH', async () => {
				const { getAdjustTroveSteps } = await import('#lib/internals/recipes/adjustTrove.js');

				const steps = await getAdjustTroveSteps({ ...base, collateralChange: -(10n ** 17n) });
				await steps[steps.length - 1]!.send(write);

				expect(mockIsZapperTroveReceiver).toHaveBeenCalledWith(
					0,
					BigInt(MOCK_TROVE_ID),
					contractAddress('LeverageWETHZapper', 0)
				);
				const call = mockWriteContract.mock.calls.at(-1)![1];
				expect(call.address).toBe(contractAddress('BorrowerOperations', 0));
				expect(call.functionName).toBe('adjustTrove');
				expect(call.value).toBeUndefined();
				expect(steps[steps.length - 1]!.label).toBe('Withdraw Collateral (as WETH)');
			});

			it('borrows more from BorrowerOperations', async () => {
				const { getAdjustTroveSteps } = await import('#lib/internals/recipes/adjustTrove.js');

				const steps = await getAdjustTroveSteps({ ...base, debtChange: 500n * 10n ** 18n });
				await steps[steps.length - 1]!.send(write);

				const call = mockWriteContract.mock.calls.at(-1)![1];
				expect(call.address).toBe(contractAddress('BorrowerOperations', 0));
				expect(call.args.slice(3, 5)).toEqual([500n * 10n ** 18n, true]);
			});

			it('repays on BorrowerOperations with no BOLD approval', async () => {
				mockReadContract.mockResolvedValue(0n);
				const { getAdjustTroveSteps } = await import('#lib/internals/recipes/adjustTrove.js');

				const steps = await getAdjustTroveSteps({
					...base,
					collateralChange: -(10n ** 17n),
					debtChange: -(500n * 10n ** 18n)
				});

				expect(steps.map((step) => step.id)).toEqual(['adjustTrove']);
				await steps[0]!.send(write);
				expect(mockWriteContract.mock.calls.at(-1)![1].address).toBe(
					contractAddress('BorrowerOperations', 0)
				);
			});

			it('refuses to add ETH and borrow in one step', async () => {
				// Directly, BorrowerOperations would pull WETH rather than ETH
				const { getAdjustTroveSteps } = await import('#lib/internals/recipes/adjustTrove.js');

				await expect(
					getAdjustTroveSteps({ ...base, collateralChange: 10n ** 18n, debtChange: 10n ** 21n })
				).rejects.toThrow(/adding ETH and borrowing can't happen in one transaction/);
				expect(mockWriteContract).not.toHaveBeenCalled();
			});

			it('still adds ETH through the zapper, which needs no receiver for that', async () => {
				const { getAdjustTroveSteps } = await import('#lib/internals/recipes/adjustTrove.js');

				const steps = await getAdjustTroveSteps({ ...base, collateralChange: 10n ** 18n });
				await steps[steps.length - 1]!.send(write);

				expect(mockIsZapperTroveReceiver).not.toHaveBeenCalled();
				expect(mockMayZapperPayIn).toHaveBeenCalledWith(
					0,
					BigInt(MOCK_TROVE_ID),
					contractAddress('LeverageWETHZapper', 0)
				);
				expect(mockWriteContract.mock.calls.at(-1)![1].address).toBe(
					contractAddress('LeverageWETHZapper', 0)
				);
			});

			// Once a trove names an add manager, BorrowerOperations takes a deposit
			// from it, the remove manager and the owner alone. The deposit was built
			// all the same: with a repayment beside it the approval was mined and paid
			// for first, and then the owner was told only the owner can do this
			it.each([
				['a deposit', 0n],
				['a deposit beside a repayment', -(500n * 10n ** 18n)]
			])(
				'refuses %s the zapper may not make, before anything is sent',
				async (_label, debtChange) => {
					mockMayZapperPayIn.mockResolvedValue(false);
					const { getAdjustTroveSteps } = await import('#lib/internals/recipes/adjustTrove.js');
					const { describeFlowStartError } = await import('#lib/internals/recipes/startError.js');

					const refused = await getAdjustTroveSteps({
						...base,
						collateralChange: 10n ** 18n,
						debtChange
					}).then(
						() => null,
						(error: unknown) => error
					);

					expect(describeFlowStartError(refused)).toMatch(
						/^This loan takes collateral only from its owner and the add manager it names.*take that manager off the loan first\.$/
					);
					expect(mockWriteContract).not.toHaveBeenCalled();
				}
			);

			it('repays without asking who may pay in: the owner calls BorrowerOperations', async () => {
				mockMayZapperPayIn.mockResolvedValue(false);
				const { getAdjustTroveSteps } = await import('#lib/internals/recipes/adjustTrove.js');

				const steps = await getAdjustTroveSteps({ ...base, debtChange: -(500n * 10n ** 18n) });

				expect(steps.map((step) => step.id)).toEqual(['adjustTrove']);
				expect(mockMayZapperPayIn).not.toHaveBeenCalled();
			});
		});

		describe('LST branch', () => {
			const request: AdjustTroveRequest = {
				recipeId: 'adjustTrove',
				account: MOCK_ACCOUNT,
				branchId: 1, // WSTETH
				troveId: MOCK_TROVE_ID,
				collateralChange: 1000000000000000000n, // +1 WSTETH
				debtChange: 0n,
				maxUpfrontFee: 100000000000000000000n
			};

			it('uses BorrowerOperations for LST deposit', async () => {
				mockReadContract.mockResolvedValue(2000000000000000000n); // Sufficient allowance

				const { getAdjustTroveSteps } = await import('#lib/internals/recipes/adjustTrove.js');

				const steps = await getAdjustTroveSteps(request);
				const adjustStep = steps.find((s) => s.id === 'adjustTrove')!;
				await adjustStep.send(write);

				expect(mockWriteContract).toHaveBeenCalledWith(
					expect.anything(),
					expect.objectContaining({
						functionName: 'adjustTrove'
					})
				);
			});

			it('does not include value for LST', async () => {
				mockReadContract.mockResolvedValue(2000000000000000000n);

				const { getAdjustTroveSteps } = await import('#lib/internals/recipes/adjustTrove.js');

				const steps = await getAdjustTroveSteps(request);
				const adjustStep = steps.find((s) => s.id === 'adjustTrove')!;
				await adjustStep.send(write);

				const call = mockWriteContract.mock.calls[0]![1];
				expect(call.value).toBeUndefined();
			});
		});

		describe('approval execution', () => {
			it('executes collateral approval for LST', async () => {
				mockReadContract.mockResolvedValue(0n);

				const request: AdjustTroveRequest = {
					recipeId: 'adjustTrove',
					account: MOCK_ACCOUNT,
					branchId: 2, // RETH
					troveId: MOCK_TROVE_ID,
					collateralChange: 1000000000000000000n,
					debtChange: 0n,
					maxUpfrontFee: 100000000000000000000n
				};

				const { getAdjustTroveSteps } = await import('#lib/internals/recipes/adjustTrove.js');

				const steps = await getAdjustTroveSteps(request);
				expect(steps[0]!.id).toBe('approveCollateral');

				await steps[0]!.send(write);

				expect(mockWriteContract).toHaveBeenCalledWith(
					expect.anything(),
					expect.objectContaining({
						functionName: 'approve'
					})
				);
			});

			it('executes BOLD approval for a repayment the zapper pulls', async () => {
				mockReadContract.mockResolvedValue(0n);

				const request: AdjustTroveRequest = {
					recipeId: 'adjustTrove',
					account: MOCK_ACCOUNT,
					branchId: 0,
					troveId: MOCK_TROVE_ID,
					// Withdrawn as ETH, so through the zapper, which pulls the BOLD
					collateralChange: -100000000000000000n,
					debtChange: -500000000000000000000n,
					maxUpfrontFee: 100000000000000000000n
				};

				const { getAdjustTroveSteps } = await import('#lib/internals/recipes/adjustTrove.js');

				const steps = await getAdjustTroveSteps(request);
				expect(steps[0]!.id).toBe('approveBold');

				await steps[0]!.send(write);

				expect(mockWriteContract).toHaveBeenCalledWith(
					expect.anything(),
					expect.objectContaining({
						functionName: 'approve'
					})
				);
			});

			it('submits the approval without waiting for a receipt', async () => {
				mockReadContract.mockResolvedValue(0n);

				const request: AdjustTroveRequest = {
					recipeId: 'adjustTrove',
					account: MOCK_ACCOUNT,
					branchId: 1,
					troveId: MOCK_TROVE_ID,
					collateralChange: 1000000000000000000n,
					debtChange: 0n,
					maxUpfrontFee: 100000000000000000000n
				};

				const { getAdjustTroveSteps } = await import('#lib/internals/recipes/adjustTrove.js');

				const steps = await getAdjustTroveSteps(request);
				await steps[0]!.send(write);

				// A step only submits and returns — receipt handling belongs to the
				// transaction context, which resolves a Safe proposal hash first and
				// checks the receipt status (viem resolves on a mined revert).
				expect(mockWaitForTransactionReceipt).not.toHaveBeenCalled();
			});
		});

		describe('debt change handling', () => {
			it('passes positive debt change correctly', async () => {
				const request: AdjustTroveRequest = {
					recipeId: 'adjustTrove',
					account: MOCK_ACCOUNT,
					branchId: 0,
					troveId: MOCK_TROVE_ID,
					collateralChange: 0n,
					debtChange: 1000000000000000000000n, // +1000 BOLD
					maxUpfrontFee: 100000000000000000000n
				};

				const { getAdjustTroveSteps } = await import('#lib/internals/recipes/adjustTrove.js');

				const steps = await getAdjustTroveSteps(request);
				await steps[0]!.send(write);

				const call = mockWriteContract.mock.calls[0]![1];
				expect(call.args[3]).toBe(1000000000000000000000n); // debtChange
				expect(call.args[4]).toBe(true); // isDebtIncrease
			});

			it('passes negative debt change as absolute value', async () => {
				mockReadContract.mockResolvedValue(1000000000000000000000n); // Sufficient BOLD allowance

				const request: AdjustTroveRequest = {
					recipeId: 'adjustTrove',
					account: MOCK_ACCOUNT,
					branchId: 0,
					troveId: MOCK_TROVE_ID,
					collateralChange: 0n,
					debtChange: -500000000000000000000n, // -500 BOLD
					maxUpfrontFee: 100000000000000000000n
				};

				const { getAdjustTroveSteps } = await import('#lib/internals/recipes/adjustTrove.js');

				const steps = await getAdjustTroveSteps(request);
				await steps[0]!.send(write);

				const call = mockWriteContract.mock.calls[0]![1];
				expect(call.args[3]).toBe(500000000000000000000n); // Absolute value
				expect(call.args[4]).toBe(false); // isDebtIncrease = false
			});
		});
	});

	describe('flow definition', () => {
		const baseRequest: AdjustTroveRequest = {
			recipeId: 'adjustTrove',
			account: MOCK_ACCOUNT,
			branchId: 0,
			troveId: MOCK_TROVE_ID,
			collateralChange: 1000000000000000000n,
			debtChange: 500000000000000000000n,
			maxUpfrontFee: 100000000000000000000n
		};

		it('returns correct title', async () => {
			const { adjustTroveRecipe } = await import('#lib/internals/recipes/adjustTrove.js');

			const flowDef = adjustTroveRecipe;

			expect(flowDef.title).toBe('Adjust Position');
		});

		it('returns correct success message for ETH', async () => {
			const { adjustTroveRecipe } = await import('#lib/internals/recipes/adjustTrove.js');

			expect(adjustTroveRecipe.getSuccessMessage(baseRequest)).toBe(
				'Successfully adjusted your ETH position'
			);
		});

		it('returns correct success message for WSTETH', async () => {
			const { adjustTroveRecipe } = await import('#lib/internals/recipes/adjustTrove.js');

			const wstethRequest = { ...baseRequest, branchId: 1 as BranchId };

			expect(adjustTroveRecipe.getSuccessMessage(wstethRequest)).toBe(
				'Successfully adjusted your WSTETH position'
			);
		});

		it('returns correct success message for RETH', async () => {
			const { adjustTroveRecipe } = await import('#lib/internals/recipes/adjustTrove.js');

			const rethRequest = { ...baseRequest, branchId: 2 as BranchId };

			expect(adjustTroveRecipe.getSuccessMessage(rethRequest)).toBe(
				'Successfully adjusted your RETH position'
			);
		});

		it('returns correct back link', async () => {
			const { adjustTroveRecipe } = await import('#lib/internals/recipes/adjustTrove.js');

			const backLink = adjustTroveRecipe.getBackLink(baseRequest);

			expect(backLink.path).toBe('loan/colldebt/');
			expect(backLink.search).toBe(`?coll=0&trove=${MOCK_TROVE_ID}`);
			expect(backLink.label).toBe('Back to Loan');
		});

		it('returns correct success link', async () => {
			const { adjustTroveRecipe } = await import('#lib/internals/recipes/adjustTrove.js');

			const successLink = adjustTroveRecipe.getSuccessLink(baseRequest);

			expect(successLink.path).toBe('/');
			expect(successLink.label).toBe('View Dashboard');
		});
	});

	describe('error handling', () => {
		const baseRequest: AdjustTroveRequest = {
			recipeId: 'adjustTrove',
			account: MOCK_ACCOUNT,
			branchId: 0,
			troveId: MOCK_TROVE_ID,
			collateralChange: 1000000000000000000n,
			debtChange: 0n,
			maxUpfrontFee: 100000000000000000000n
		};

		it('throws when writeContract fails', async () => {
			mockWriteContract.mockRejectedValue(new Error('User rejected'));

			const { getAdjustTroveSteps } = await import('#lib/internals/recipes/adjustTrove.js');

			const steps = await getAdjustTroveSteps(baseRequest);

			await expect(steps[0]!.send(write)).rejects.toThrow('User rejected');
		});

		it('throws when collateral approval check fails', async () => {
			mockReadContract.mockRejectedValue(new Error('RPC error'));

			const { getAdjustTroveSteps } = await import('#lib/internals/recipes/adjustTrove.js');

			const wstethRequest = { ...baseRequest, branchId: 1 as BranchId };

			await expect(getAdjustTroveSteps(wstethRequest)).rejects.toThrow('RPC error');
		});

		it('throws when BOLD approval check fails', async () => {
			mockReadContract.mockRejectedValue(new Error('Network error'));

			const { getAdjustTroveSteps } = await import('#lib/internals/recipes/adjustTrove.js');

			// ETH withdrawn with it, so through the zapper, which needs the allowance
			const repayRequest = { ...baseRequest, collateralChange: -1n, debtChange: -500n };

			await expect(getAdjustTroveSteps(repayRequest)).rejects.toThrow('Network error');
		});

		it('throws when collateral approval transaction fails', async () => {
			mockReadContract.mockResolvedValue(0n);
			mockWriteContract.mockRejectedValue(new Error('Approval rejected'));

			const { getAdjustTroveSteps } = await import('#lib/internals/recipes/adjustTrove.js');

			const wstethRequest = { ...baseRequest, branchId: 1 as BranchId };
			const steps = await getAdjustTroveSteps(wstethRequest);

			await expect(steps[0]!.send(write)).rejects.toThrow('Approval rejected');
		});

		it('throws when BOLD approval transaction fails', async () => {
			mockReadContract.mockResolvedValue(0n);
			mockWriteContract.mockRejectedValue(new Error('BOLD approval failed'));

			const { getAdjustTroveSteps } = await import('#lib/internals/recipes/adjustTrove.js');

			const repayRequest = { ...baseRequest, collateralChange: -1n, debtChange: -500n };
			const steps = await getAdjustTroveSteps(repayRequest);

			expect(steps[0]!.id).toBe('approveBold');
			await expect(steps[0]!.send(write)).rejects.toThrow('BOLD approval failed');
		});

		it('throws when adjust transaction fails after the approval', async () => {
			mockReadContract.mockResolvedValue(0n);
			mockWriteContract
				.mockResolvedValueOnce(MOCK_TX_HASH) // Collateral approval
				.mockRejectedValueOnce(new Error('Adjust failed')); // Adjust trove

			const { getAdjustTroveSteps } = await import('#lib/internals/recipes/adjustTrove.js');

			const request: AdjustTroveRequest = {
				...baseRequest,
				branchId: 1 as BranchId,
				collateralChange: 1000000000000000000n,
				debtChange: -500000000000000000000n
			};

			const steps = await getAdjustTroveSteps(request);

			await steps[0]!.send(write); // Collateral approval

			await expect(steps[1]!.send(write)).rejects.toThrow('Adjust failed');
		});
	});

	describe('edge cases', () => {
		it('handles very large collateral amounts', async () => {
			const request: AdjustTroveRequest = {
				recipeId: 'adjustTrove',
				account: MOCK_ACCOUNT,
				branchId: 0,
				troveId: MOCK_TROVE_ID,
				collateralChange: 1000000000000000000000000n, // 1M ETH
				debtChange: 0n,
				maxUpfrontFee: 100000000000000000000n
			};

			const { getAdjustTroveSteps } = await import('#lib/internals/recipes/adjustTrove.js');

			const steps = await getAdjustTroveSteps(request);
			await steps[0]!.send(write);

			const call = mockWriteContract.mock.calls[0]![1];
			expect(call.args[1]).toBe(1000000000000000000000000n);
		});

		it('handles very large debt amounts', async () => {
			const request: AdjustTroveRequest = {
				recipeId: 'adjustTrove',
				account: MOCK_ACCOUNT,
				branchId: 0,
				troveId: MOCK_TROVE_ID,
				collateralChange: 0n,
				debtChange: 10000000000000000000000000n, // 10M BOLD
				maxUpfrontFee: 100000000000000000000n
			};

			const { getAdjustTroveSteps } = await import('#lib/internals/recipes/adjustTrove.js');

			const steps = await getAdjustTroveSteps(request);
			await steps[0]!.send(write);

			const call = mockWriteContract.mock.calls[0]![1];
			expect(call.args[3]).toBe(10000000000000000000000000n);
		});

		it('handles trove ID as string number', async () => {
			const request: AdjustTroveRequest = {
				recipeId: 'adjustTrove',
				account: MOCK_ACCOUNT,
				branchId: 0,
				troveId: '99999999999999999999', // Large number as string
				collateralChange: 1000000000000000000n,
				debtChange: 0n,
				maxUpfrontFee: 100000000000000000000n
			};

			const { getAdjustTroveSteps } = await import('#lib/internals/recipes/adjustTrove.js');

			const steps = await getAdjustTroveSteps(request);
			await steps[0]!.send(write);

			const call = mockWriteContract.mock.calls[0]![1];
			expect(call.args[0]).toBe(BigInt('99999999999999999999'));
		});

		it('handles all branch types', async () => {
			const branches = [0, 1, 2] as BranchId[];
			const symbols = ['ETH', 'WSTETH', 'RETH'];

			for (let i = 0; i < branches.length; i++) {
				vi.resetModules();

				mockReadContract = vi.fn().mockResolvedValue(2000000000000000000n);
				mockWriteContract = vi.fn().mockResolvedValue(MOCK_TX_HASH);

				vi.doMock('#lib/internals/troves/troveData.js', async (importOriginal) => ({
					...(await importOriginal<typeof import('#lib/internals/troves/troveData.js')>()),
					isZapperTroveReceiver: mockIsZapperTroveReceiver
				}));

				vi.doMock('viem/actions', async (importOriginal) => ({
					...(await importOriginal<typeof import('viem/actions')>()),
					waitForTransactionReceipt: vi.fn().mockResolvedValue({ status: 'success' })
				}));
				vi.doMock('@wagmi/core', () => ({
					readContract: mockReadContract,
					writeContract: encodingWrite(mockWriteContract),
					// The layer simulates every write first; these pass it through
					simulateContract: vi.fn().mockResolvedValue({ result: undefined, request: {} }),
					getBlockNumber: vi.fn().mockResolvedValue(0n)
				}));

				vi.doMock('#lib/internals/web3/index.js', () => ({
					wagmiConfig: { getClient: () => ({}) },
					...placeholderContracts()
				}));

				await tellSending();
				const { adjustTroveRecipe } = await import('#lib/internals/recipes/adjustTrove.js');

				const request: AdjustTroveRequest = {
					recipeId: 'adjustTrove',
					account: MOCK_ACCOUNT,
					branchId: branches[i]!,
					troveId: MOCK_TROVE_ID,
					collateralChange: 1000000000000000000n,
					debtChange: 0n,
					maxUpfrontFee: 100000000000000000000n
				};

				expect(adjustTroveRecipe.getSuccessMessage(request)).toContain(symbols[i]);
			}
		});

		it('handles max uint256 allowances', async () => {
			const maxUint256 =
				115792089237316195423570985008687907853269984665640564039457584007913129639935n;
			mockReadContract.mockResolvedValue(maxUint256);

			const request: AdjustTroveRequest = {
				recipeId: 'adjustTrove',
				account: MOCK_ACCOUNT,
				branchId: 1,
				troveId: MOCK_TROVE_ID,
				collateralChange: 1000000000000000000n,
				debtChange: -500000000000000000000n,
				maxUpfrontFee: 100000000000000000000n
			};

			const { getAdjustTroveSteps } = await import('#lib/internals/recipes/adjustTrove.js');

			const steps = await getAdjustTroveSteps(request);

			// Should skip both approvals
			expect(steps.length).toBe(1);
			expect(steps[0]!.id).toBe('adjustTrove');
		});
	});

	describe('approval edge cases', () => {
		it('checks collateral allowance for exact amount needed', async () => {
			mockReadContract.mockResolvedValue(999999999999999999n); // 1 wei less

			const request: AdjustTroveRequest = {
				recipeId: 'adjustTrove',
				account: MOCK_ACCOUNT,
				branchId: 1,
				troveId: MOCK_TROVE_ID,
				collateralChange: 1000000000000000000n,
				debtChange: 0n,
				maxUpfrontFee: 100000000000000000000n
			};

			const { getAdjustTroveSteps } = await import('#lib/internals/recipes/adjustTrove.js');

			const steps = await getAdjustTroveSteps(request);

			expect(steps.length).toBe(2);
			expect(steps[0]!.id).toBe('approveCollateral');
		});

		it('checks BOLD allowance for exact repay amount', async () => {
			mockReadContract.mockResolvedValue(499999999999999999999n); // 1 wei less than 500 BOLD

			const request: AdjustTroveRequest = {
				recipeId: 'adjustTrove',
				account: MOCK_ACCOUNT,
				branchId: 0,
				troveId: MOCK_TROVE_ID,
				// ETH added with it, so through the zapper, which pulls the BOLD
				collateralChange: 1000000000000000000n,
				debtChange: -500000000000000000000n,
				maxUpfrontFee: 100000000000000000000n
			};

			const { getAdjustTroveSteps } = await import('#lib/internals/recipes/adjustTrove.js');

			const steps = await getAdjustTroveSteps(request);

			expect(steps.length).toBe(2);
			expect(steps[0]!.id).toBe('approveBold');
		});

		it('does not require BOLD approval for borrowing', async () => {
			const request: AdjustTroveRequest = {
				recipeId: 'adjustTrove',
				account: MOCK_ACCOUNT,
				branchId: 0,
				troveId: MOCK_TROVE_ID,
				collateralChange: 0n,
				debtChange: 1000000000000000000000n, // Borrowing, not repaying
				maxUpfrontFee: 100000000000000000000n
			};

			const { getAdjustTroveSteps } = await import('#lib/internals/recipes/adjustTrove.js');

			const steps = await getAdjustTroveSteps(request);

			// Should not check BOLD allowance for borrowing
			expect(mockReadContract).not.toHaveBeenCalled();
			expect(steps.length).toBe(1);
		});

		it('does not require collateral approval for withdrawal', async () => {
			const request: AdjustTroveRequest = {
				recipeId: 'adjustTrove',
				account: MOCK_ACCOUNT,
				branchId: 1, // WSTETH
				troveId: MOCK_TROVE_ID,
				collateralChange: -1000000000000000000n, // Withdrawing, not depositing
				debtChange: 0n,
				maxUpfrontFee: 100000000000000000000n
			};

			const { getAdjustTroveSteps } = await import('#lib/internals/recipes/adjustTrove.js');

			const steps = await getAdjustTroveSteps(request);

			// Should not check collateral allowance for withdrawal
			expect(mockReadContract).not.toHaveBeenCalled();
			expect(steps.length).toBe(1);
		});
	});
});

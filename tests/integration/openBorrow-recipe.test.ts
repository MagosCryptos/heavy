import { describe, it, expect, beforeEach, vi, afterEach } from 'vitest';
import type { WriteContract } from '#lib/web3state/index.js';
import type { OpenBorrowRequest } from '#lib/internals/recipes/types.js';
import type { BranchId } from '#lib/types/index.js';
import { contractAddress, standInWriteContract, placeholderContracts } from '../mocks/realAbis.js';

// Mock addresses
const ZERO_ADDRESS = '0x0000000000000000000000000000000000000000' as const;
const MOCK_ACCOUNT = '0x1234567890123456789012345678901234567890' as const;
const MOCK_TX_HASH =
	'0xabcdef1234567890abcdef1234567890abcdef1234567890abcdef1234567890' as `0x${string}`;

// Mock wagmi functions
let mockReadContract: ReturnType<typeof vi.fn>;
let mockWriteContract: ReturnType<typeof vi.fn>;
// What a step's `send` is handed here in place of the one its transaction would
// hand it: the call, checked against its ABI, goes to the test's mock
let writeContract: WriteContract;
let mockWaitForTransactionReceipt: ReturnType<typeof vi.fn>;
let mockFindFreeOwnerIndex: ReturnType<typeof vi.fn>;

// The flow asks ownerIndex.ts for the first unused index; its derivation and
// on-chain reads are covered in tests/unit/internals/troves/ownerIndex.test.ts
function mockOwnerIndex() {
	mockFindFreeOwnerIndex = vi.fn().mockResolvedValue(0);
	vi.doMock('#lib/internals/troves/ownerIndex.js', () => ({
		findFreeOwnerIndex: mockFindFreeOwnerIndex
	}));
}

describe('OpenBorrow Flow Integration', () => {
	beforeEach(async () => {
		vi.clearAllMocks();
		vi.resetModules();

		// Reset mock functions
		mockReadContract = vi.fn();
		mockWriteContract = vi.fn().mockResolvedValue(MOCK_TX_HASH);
		writeContract = standInWriteContract(mockWriteContract);
		mockWaitForTransactionReceipt = vi.fn().mockResolvedValue({ status: 'success' });

		// Mock wagmi
		vi.doMock('viem/actions', async (importOriginal) => ({
			...(await importOriginal<typeof import('viem/actions')>()),
			waitForTransactionReceipt: mockWaitForTransactionReceipt
		}));
		vi.doMock('@wagmi/core', () => ({
			readContract: mockReadContract,
			getBlockNumber: vi.fn().mockResolvedValue(0n),
			getBlock: vi.fn().mockResolvedValue({
				number: 0n,
				hash: '0x0000000000000000000000000000000000000000000000000000000000000001'
			}),
			getClient: vi.fn()
		}));

		// Mock web3 module: placeholder addresses, the real ABIs
		vi.doMock('#lib/internals/web3/index.js', () => ({
			CHAIN_CONFIG: { id: 1, name: 'Ethereum' },
			wagmiConfig: { chains: [], getClient: () => ({}) },
			...placeholderContracts()
		}));
	});

	beforeEach(() => {
		mockOwnerIndex();
	});

	afterEach(() => {
		vi.resetModules();
	});

	describe('getOpenBorrowSteps', () => {
		describe('ETH branch (branchId: 0)', () => {
			const ethRequest: OpenBorrowRequest = {
				recipeId: 'openBorrow',
				account: MOCK_ACCOUNT,
				branchId: 0,
				collateralAmount: 1000000000000000000n, // 1 ETH
				borrowAmount: 2000000000000000000000n, // 2000 BOLD
				interestRate: 50000000000000000n, // 5%
				maxUpfrontFee:
					115792089237316195423570985008687907853269984665640564039457584007913129639935n
			};

			it('returns single step without approval for ETH', async () => {
				const { getOpenBorrowSteps } = await import('#lib/internals/recipes/openBorrow.js');

				const steps = await getOpenBorrowSteps(ethRequest);

				expect(steps.length).toBe(1);
				expect(steps[0]!.id).toBe('openTrove');
				expect(steps[0]!.label).toBe('Open Position');
			});

			it('does not check allowance for ETH', async () => {
				const { getOpenBorrowSteps } = await import('#lib/internals/recipes/openBorrow.js');

				await getOpenBorrowSteps(ethRequest);

				// readContract should not be called for allowance check
				expect(mockReadContract).not.toHaveBeenCalledWith(
					expect.anything(),
					expect.objectContaining({
						functionName: 'allowance'
					})
				);
			});
		});

		describe('WSTETH branch (branchId: 1)', () => {
			const wstethRequest: OpenBorrowRequest = {
				recipeId: 'openBorrow',
				account: MOCK_ACCOUNT,
				branchId: 1,
				collateralAmount: 1000000000000000000n, // 1 WSTETH
				borrowAmount: 2000000000000000000000n, // 2000 BOLD
				interestRate: 50000000000000000n, // 5%
				maxUpfrontFee:
					115792089237316195423570985008687907853269984665640564039457584007913129639935n
			};

			it('returns approval step when allowance is insufficient', async () => {
				// Mock low allowance
				mockReadContract.mockResolvedValue(0n);

				const { getOpenBorrowSteps } = await import('#lib/internals/recipes/openBorrow.js');

				const steps = await getOpenBorrowSteps(wstethRequest);

				expect(steps.length).toBe(2);
				expect(steps[0]!.id).toBe('approve');
				expect(steps[0]!.label).toBe('Approve WSTETH');
				expect(steps[1]!.id).toBe('openTrove');
				expect(steps[1]!.label).toBe('Open Position');
			});

			it('skips approval step when allowance is sufficient', async () => {
				// Mock sufficient allowance
				mockReadContract.mockResolvedValue(2000000000000000000n); // More than collateralAmount

				const { getOpenBorrowSteps } = await import('#lib/internals/recipes/openBorrow.js');

				const steps = await getOpenBorrowSteps(wstethRequest);

				expect(steps.length).toBe(1);
				expect(steps[0]!.id).toBe('openTrove');
			});

			it('checks collateral allowance against the LST zapper', async () => {
				mockReadContract.mockResolvedValue(0n);

				const { getOpenBorrowSteps } = await import('#lib/internals/recipes/openBorrow.js');

				await getOpenBorrowSteps(wstethRequest);

				// Allowance is checked as [owner, spender]; spender must be the
				// LeverageLSTZapper (the mock returns its placeholder address),
				// not BorrowerOperations.
				expect(mockReadContract).toHaveBeenCalledWith(
					expect.anything(),
					expect.objectContaining({
						functionName: 'allowance',
						args: [MOCK_ACCOUNT, contractAddress('LeverageLSTZapper', 1)]
					})
				);
			});
		});

		describe('RETH branch (branchId: 2)', () => {
			const rethRequest: OpenBorrowRequest = {
				recipeId: 'openBorrow',
				account: MOCK_ACCOUNT,
				branchId: 2,
				collateralAmount: 1000000000000000000n, // 1 RETH
				borrowAmount: 2000000000000000000000n, // 2000 BOLD
				interestRate: 50000000000000000n, // 5%
				maxUpfrontFee:
					115792089237316195423570985008687907853269984665640564039457584007913129639935n
			};

			it('returns approval step when allowance is insufficient', async () => {
				mockReadContract.mockResolvedValue(0n);

				const { getOpenBorrowSteps } = await import('#lib/internals/recipes/openBorrow.js');

				const steps = await getOpenBorrowSteps(rethRequest);

				expect(steps.length).toBe(2);
				expect(steps[0]!.id).toBe('approve');
				expect(steps[0]!.label).toBe('Approve RETH');
				expect(steps[1]!.id).toBe('openTrove');
			});

			it('skips approval when exact allowance matches', async () => {
				// Exact match should NOT need approval
				mockReadContract.mockResolvedValue(1000000000000000000n);

				const { getOpenBorrowSteps } = await import('#lib/internals/recipes/openBorrow.js');

				const steps = await getOpenBorrowSteps(rethRequest);

				expect(steps.length).toBe(1);
				expect(steps[0]!.id).toBe('openTrove');
			});
		});
	});

	describe('step execution', () => {
		describe('ETH branch execution', () => {
			const ethRequest: OpenBorrowRequest = {
				recipeId: 'openBorrow',
				account: MOCK_ACCOUNT,
				branchId: 0,
				collateralAmount: 1000000000000000000n, // 1 ETH
				borrowAmount: 2000000000000000000000n, // 2000 BOLD
				interestRate: 50000000000000000n, // 5%
				maxUpfrontFee: 100000000000000000000n // 100 BOLD max fee
			};

			beforeEach(() => {
				// Mock hint helpers responses
				mockReadContract
					.mockResolvedValueOnce(100n) // getSize - 100 troves
					.mockResolvedValueOnce([123n]) // getApproxHint returns approxHint
					.mockResolvedValueOnce([50n, 75n]); // findInsertPosition returns [upperHint, lowerHint]
			});

			it('executes openTrove via Zapper with raw ETH', async () => {
				const { getOpenBorrowSteps } = await import('#lib/internals/recipes/openBorrow.js');

				const steps = await getOpenBorrowSteps(ethRequest);
				const result = await steps[0]!.send(writeContract);

				expect(result).toBe(MOCK_TX_HASH);
				expect(mockWriteContract).toHaveBeenCalledTimes(1);
			});

			it('calls writeContract with correct Zapper function', async () => {
				const { getOpenBorrowSteps } = await import('#lib/internals/recipes/openBorrow.js');

				const steps = await getOpenBorrowSteps(ethRequest);
				await steps[0]!.send(writeContract);

				expect(mockWriteContract).toHaveBeenCalledWith(
					expect.objectContaining({
						functionName: 'openTroveWithRawETH'
					})
				);
			});

			it('includes ETH gas compensation in value', async () => {
				const { getOpenBorrowSteps } = await import('#lib/internals/recipes/openBorrow.js');

				const steps = await getOpenBorrowSteps(ethRequest);
				await steps[0]!.send(writeContract);

				const ETH_GAS_COMPENSATION = 37500000000000000n; // 0.0375 ETH
				const expectedValue = ethRequest.collateralAmount + ETH_GAS_COMPENSATION;

				expect(mockWriteContract).toHaveBeenCalledWith(
					expect.objectContaining({
						value: expectedValue
					})
				);
			});

			it('passes correct parameters to Zapper', async () => {
				const { getOpenBorrowSteps } = await import('#lib/internals/recipes/openBorrow.js');

				const steps = await getOpenBorrowSteps(ethRequest);
				await steps[0]!.send(writeContract);

				const call = mockWriteContract.mock.calls[0]![0];
				expect(call.args[0]).toMatchObject({
					owner: MOCK_ACCOUNT,
					ownerIndex: 0n,
					collAmount: 0n, // ETH sent as value, not in args
					boldAmount: ethRequest.borrowAmount,
					annualInterestRate: ethRequest.interestRate,
					maxUpfrontFee: ethRequest.maxUpfrontFee
				});
			});

			// Opened with no add manager, remove manager or receiver: BorrowerOperations
			// then lets anyone add collateral or repay, and pays out to the owner
			it('sets no manager and no receiver, and joins no batch', async () => {
				const { getOpenBorrowSteps } = await import('#lib/internals/recipes/openBorrow.js');

				const steps = await getOpenBorrowSteps(ethRequest);
				await steps[0]!.send(writeContract);

				expect(mockWriteContract.mock.calls[0]![0].args[0]).toMatchObject({
					batchManager: ZERO_ADDRESS,
					addManager: ZERO_ADDRESS,
					removeManager: ZERO_ADDRESS,
					receiver: ZERO_ADDRESS
				});
			});

			// The protocol requires a zero rate when the batch's rate applies
			it('joins the batch manager asked for, at no rate of its own', async () => {
				const { getOpenBorrowSteps } = await import('#lib/internals/recipes/openBorrow.js');
				const manager = '0x00000000000000000000000000000000000000aa' as const;

				// The hints are looked up at the batch's own rate, which is read first
				mockReadContract
					.mockReset()
					.mockResolvedValueOnce({ annualInterestRate: 40n * 10n ** 15n })
					.mockResolvedValueOnce(100n)
					.mockResolvedValueOnce([123n])
					.mockResolvedValueOnce([50n, 75n]);

				const steps = await getOpenBorrowSteps({ ...ethRequest, batchManager: manager });
				await steps[0]!.send(writeContract);

				expect(mockWriteContract.mock.calls[0]![0].args[0]).toMatchObject({
					batchManager: manager,
					annualInterestRate: 0n
				});
			});
		});

		describe('owner index', () => {
			const ethRequest: OpenBorrowRequest = {
				recipeId: 'openBorrow',
				account: MOCK_ACCOUNT,
				branchId: 0,
				collateralAmount: 1000000000000000000n,
				borrowAmount: 2000000000000000000000n,
				interestRate: 50000000000000000n,
				maxUpfrontFee: 100000000000000000000n
			};

			beforeEach(() => {
				mockReadContract.mockImplementation(async (_config, { functionName }) => {
					if (functionName === 'allowance') return 10n ** 30n;
					if (functionName === 'getSize') return 100n;
					if (functionName === 'getApproxHint') return [123n, 0n, 0n];
					if (functionName === 'findInsertPosition') return [50n, 75n];
					throw new Error(`unexpected read: ${functionName}`);
				});
			});

			it('opens at the first index the account has never used', async () => {
				// An account holding (or having closed) a trove at index 0 would
				// revert with TroveExists there
				mockFindFreeOwnerIndex.mockResolvedValue(3);
				const { getOpenBorrowSteps } = await import('#lib/internals/recipes/openBorrow.js');

				const steps = await getOpenBorrowSteps(ethRequest);
				await steps[0]!.send(writeContract);

				expect(mockWriteContract.mock.calls[0]![0].args[0].ownerIndex).toBe(3n);
			});

			it.each([
				[0, contractAddress('LeverageWETHZapper', 0)],
				[1, contractAddress('LeverageLSTZapper', 1)],
				[2, contractAddress('LeverageLSTZapper', 2)]
			] as const)(
				'looks up indexes on the zapper that opens it (branch %i)',
				async (branchId, zapper) => {
					const { getOpenBorrowSteps } = await import('#lib/internals/recipes/openBorrow.js');

					const steps = await getOpenBorrowSteps({ ...ethRequest, branchId });
					await steps[steps.length - 1]!.send(writeContract);

					expect(mockFindFreeOwnerIndex).toHaveBeenCalledWith(branchId, zapper, MOCK_ACCOUNT);
				}
			);
		});

		describe('LST branch execution', () => {
			const wstethRequest: OpenBorrowRequest = {
				recipeId: 'openBorrow',
				account: MOCK_ACCOUNT,
				branchId: 1,
				collateralAmount: 1000000000000000000n, // 1 WSTETH
				borrowAmount: 2000000000000000000000n, // 2000 BOLD
				interestRate: 50000000000000000n, // 5%
				maxUpfrontFee: 100000000000000000000n
			};

			beforeEach(() => {
				// Mock sufficient allowance (skip approval)
				mockReadContract
					.mockResolvedValueOnce(2000000000000000000n) // allowance check
					.mockResolvedValueOnce(100n) // getSize
					.mockResolvedValueOnce([123n]) // getApproxHint
					.mockResolvedValueOnce([50n, 75n]); // findInsertPosition
			});

			it('executes openTrove via the LST zapper', async () => {
				const { getOpenBorrowSteps } = await import('#lib/internals/recipes/openBorrow.js');

				const steps = await getOpenBorrowSteps(wstethRequest);
				const result = await steps[0]!.send(writeContract);

				expect(result).toBe(MOCK_TX_HASH);
			});

			it('calls openTroveWithRawETH on the LST zapper', async () => {
				const { getOpenBorrowSteps } = await import('#lib/internals/recipes/openBorrow.js');

				const steps = await getOpenBorrowSteps(wstethRequest);
				await steps[0]!.send(writeContract);

				expect(mockWriteContract).toHaveBeenCalledWith(
					expect.objectContaining({
						functionName: 'openTroveWithRawETH'
					})
				);
			});

			it('sends only the ETH gas compensation as value for LST', async () => {
				const { getOpenBorrowSteps } = await import('#lib/internals/recipes/openBorrow.js');

				const steps = await getOpenBorrowSteps(wstethRequest);
				await steps[0]!.send(writeContract);

				// The LST collateral is pulled via transferFrom, so value is only the
				// gas compensation (not collateral + gas comp as on the ETH branch).
				const ETH_GAS_COMPENSATION = 37500000000000000n; // 0.0375 ETH
				const call = mockWriteContract.mock.calls[0]![0];
				expect(call.value).toBe(ETH_GAS_COMPENSATION);
			});

			it('passes collateral amount in the struct for LST', async () => {
				const { getOpenBorrowSteps } = await import('#lib/internals/recipes/openBorrow.js');

				const steps = await getOpenBorrowSteps(wstethRequest);
				await steps[0]!.send(writeContract);

				const call = mockWriteContract.mock.calls[0]![0];
				// For the LST zapper: args[0] is the OpenTroveParams struct with the
				// real LST amount as collAmount.
				expect(call.args[0].collAmount).toBe(wstethRequest.collateralAmount);
				expect(call.args[0].boldAmount).toBe(wstethRequest.borrowAmount);
			});

			it('sets no manager and no receiver, and joins no batch', async () => {
				const { getOpenBorrowSteps } = await import('#lib/internals/recipes/openBorrow.js');

				const steps = await getOpenBorrowSteps(wstethRequest);
				await steps[0]!.send(writeContract);

				expect(mockWriteContract.mock.calls[0]![0].args[0]).toMatchObject({
					batchManager: ZERO_ADDRESS,
					addManager: ZERO_ADDRESS,
					removeManager: ZERO_ADDRESS,
					receiver: ZERO_ADDRESS
				});
			});

			it('joins the batch manager asked for, at no rate of its own', async () => {
				const { getOpenBorrowSteps } = await import('#lib/internals/recipes/openBorrow.js');
				const manager = '0x00000000000000000000000000000000000000aa' as const;

				mockReadContract
					.mockReset()
					.mockResolvedValueOnce(2000000000000000000n) // allowance
					.mockResolvedValueOnce({ annualInterestRate: 40n * 10n ** 15n })
					.mockResolvedValueOnce(100n)
					.mockResolvedValueOnce([123n])
					.mockResolvedValueOnce([50n, 75n]);

				const steps = await getOpenBorrowSteps({ ...wstethRequest, batchManager: manager });
				await steps[0]!.send(writeContract);

				expect(mockWriteContract.mock.calls[0]![0].args[0]).toMatchObject({
					batchManager: manager,
					annualInterestRate: 0n
				});
			});
		});

		describe('approval step execution', () => {
			const wstethRequest: OpenBorrowRequest = {
				recipeId: 'openBorrow',
				account: MOCK_ACCOUNT,
				branchId: 1,
				collateralAmount: 1000000000000000000n,
				borrowAmount: 2000000000000000000000n,
				interestRate: 50000000000000000n,
				maxUpfrontFee: 100000000000000000000n
			};

			beforeEach(() => {
				// Mock zero allowance (needs approval)
				mockReadContract.mockResolvedValue(0n);
			});

			it('approval step executes approve on collateral token', async () => {
				const { getOpenBorrowSteps } = await import('#lib/internals/recipes/openBorrow.js');

				const steps = await getOpenBorrowSteps(wstethRequest);
				expect(steps[0]!.id).toBe('approve');

				await steps[0]!.send(writeContract);

				expect(mockWriteContract).toHaveBeenCalledWith(
					expect.objectContaining({
						functionName: 'approve'
					})
				);
			});

			it('submits the approval without waiting for a receipt', async () => {
				const { getOpenBorrowSteps } = await import('#lib/internals/recipes/openBorrow.js');

				const steps = await getOpenBorrowSteps(wstethRequest);

				// A step only submits and returns — receipt handling belongs to
				// the transaction context, which resolves a Safe proposal hash
				// first and checks the receipt status (viem resolves, rather
				// than throws, on a mined revert).
				await expect(steps[0]!.send(writeContract)).resolves.toBe(MOCK_TX_HASH);
				expect(mockWaitForTransactionReceipt).not.toHaveBeenCalled();
			});
		});
	});

	describe('hint calculation', () => {
		const ethRequest: OpenBorrowRequest = {
			recipeId: 'openBorrow',
			account: MOCK_ACCOUNT,
			branchId: 0,
			collateralAmount: 1000000000000000000n,
			borrowAmount: 2000000000000000000000n,
			interestRate: 50000000000000000n,
			maxUpfrontFee: 100000000000000000000n
		};

		it('gets sorted troves size', async () => {
			mockReadContract
				.mockResolvedValueOnce(100n) // getSize
				.mockResolvedValueOnce([123n]) // getApproxHint
				.mockResolvedValueOnce([50n, 75n]); // findInsertPosition

			const { getOpenBorrowSteps } = await import('#lib/internals/recipes/openBorrow.js');

			const steps = await getOpenBorrowSteps(ethRequest);
			await steps[0]!.send(writeContract);

			expect(mockReadContract).toHaveBeenCalledWith(
				expect.anything(),
				expect.objectContaining({
					functionName: 'getSize'
				})
			);
		});

		it('gets approximate hint from HintHelpers', async () => {
			mockReadContract
				.mockResolvedValueOnce(100n) // getSize
				.mockResolvedValueOnce([123n]) // getApproxHint
				.mockResolvedValueOnce([50n, 75n]); // findInsertPosition

			const { getOpenBorrowSteps } = await import('#lib/internals/recipes/openBorrow.js');

			const steps = await getOpenBorrowSteps(ethRequest);
			await steps[0]!.send(writeContract);

			expect(mockReadContract).toHaveBeenCalledWith(
				expect.anything(),
				expect.objectContaining({
					functionName: 'getApproxHint',
					args: expect.arrayContaining([
						0n, // branchId
						ethRequest.interestRate
					])
				})
			);
		});

		it('finds insert position in SortedTroves', async () => {
			mockReadContract
				.mockResolvedValueOnce(100n) // getSize
				.mockResolvedValueOnce([123n]) // getApproxHint
				.mockResolvedValueOnce([50n, 75n]); // findInsertPosition

			const { getOpenBorrowSteps } = await import('#lib/internals/recipes/openBorrow.js');

			const steps = await getOpenBorrowSteps(ethRequest);
			await steps[0]!.send(writeContract);

			expect(mockReadContract).toHaveBeenCalledWith(
				expect.anything(),
				expect.objectContaining({
					functionName: 'findInsertPosition',
					args: expect.arrayContaining([ethRequest.interestRate])
				})
			);
		});

		it('uses hints in openTrove call', async () => {
			const upperHint = 50n;
			const lowerHint = 75n;

			mockReadContract
				.mockResolvedValueOnce(100n) // getSize
				.mockResolvedValueOnce([123n]) // getApproxHint
				.mockResolvedValueOnce([upperHint, lowerHint]); // findInsertPosition

			const { getOpenBorrowSteps } = await import('#lib/internals/recipes/openBorrow.js');

			const steps = await getOpenBorrowSteps(ethRequest);
			await steps[0]!.send(writeContract);

			const call = mockWriteContract.mock.calls[0]![0];
			// For ETH zapper: args[0] is the struct containing upperHint and lowerHint
			expect(call.args[0].upperHint).toBe(upperHint);
			expect(call.args[0].lowerHint).toBe(lowerHint);
		});
	});

	describe('flow definition', () => {
		const ethRequest: OpenBorrowRequest = {
			recipeId: 'openBorrow',
			account: MOCK_ACCOUNT,
			branchId: 0,
			collateralAmount: 1000000000000000000n,
			borrowAmount: 2000000000000000000000n,
			interestRate: 50000000000000000n,
			maxUpfrontFee: 100000000000000000000n
		};

		it('returns correct title', async () => {
			const { openBorrowRecipe } = await import('#lib/internals/recipes/openBorrow.js');

			const flowDef = openBorrowRecipe;

			expect(flowDef.title).toBe('Open Borrow Position');
		});

		it('returns correct success message for ETH', async () => {
			const { openBorrowRecipe } = await import('#lib/internals/recipes/openBorrow.js');

			expect(openBorrowRecipe.getSuccessMessage(ethRequest)).toBe(
				'Successfully opened a ETH borrow position'
			);
		});

		it('returns correct success message for WSTETH', async () => {
			const { openBorrowRecipe } = await import('#lib/internals/recipes/openBorrow.js');

			const wstethRequest = { ...ethRequest, branchId: 1 as BranchId };

			expect(openBorrowRecipe.getSuccessMessage(wstethRequest)).toBe(
				'Successfully opened a WSTETH borrow position'
			);
		});

		it('returns correct success message for RETH', async () => {
			const { openBorrowRecipe } = await import('#lib/internals/recipes/openBorrow.js');

			const rethRequest = { ...ethRequest, branchId: 2 as BranchId };

			expect(openBorrowRecipe.getSuccessMessage(rethRequest)).toBe(
				'Successfully opened a RETH borrow position'
			);
		});

		it('returns correct back link for ETH', async () => {
			const { openBorrowRecipe } = await import('#lib/internals/recipes/openBorrow.js');

			const backLink = openBorrowRecipe.getBackLink(ethRequest);

			expect(backLink.path).toBe('borrow/eth/');
			expect(backLink.label).toBe('Back to Borrow');
		});

		it('returns correct back link for WSTETH', async () => {
			const { openBorrowRecipe } = await import('#lib/internals/recipes/openBorrow.js');

			const wstethRequest = { ...ethRequest, branchId: 1 as BranchId };
			const backLink = openBorrowRecipe.getBackLink(wstethRequest);

			expect(backLink.path).toBe('borrow/wsteth/');
		});

		it('returns correct success link', async () => {
			const { openBorrowRecipe } = await import('#lib/internals/recipes/openBorrow.js');

			const successLink = openBorrowRecipe.getSuccessLink(ethRequest);

			expect(successLink.path).toBe('/');
			expect(successLink.label).toBe('View Dashboard');
		});
	});

	describe('error handling', () => {
		const ethRequest: OpenBorrowRequest = {
			recipeId: 'openBorrow',
			account: MOCK_ACCOUNT,
			branchId: 0,
			collateralAmount: 1000000000000000000n,
			borrowAmount: 2000000000000000000000n,
			interestRate: 50000000000000000n,
			maxUpfrontFee: 100000000000000000000n
		};

		it('throws when writeContract fails', async () => {
			mockReadContract
				.mockResolvedValueOnce(100n)
				.mockResolvedValueOnce([123n])
				.mockResolvedValueOnce([50n, 75n]);

			mockWriteContract.mockRejectedValue(new Error('User rejected transaction'));

			const { getOpenBorrowSteps } = await import('#lib/internals/recipes/openBorrow.js');

			const steps = await getOpenBorrowSteps(ethRequest);

			await expect(steps[0]!.send(writeContract)).rejects.toThrow('User rejected transaction');
		});

		it('throws when hint calculation fails', async () => {
			mockReadContract.mockRejectedValue(new Error('RPC error'));

			const { getOpenBorrowSteps } = await import('#lib/internals/recipes/openBorrow.js');

			const steps = await getOpenBorrowSteps(ethRequest);

			await expect(steps[0]!.send(writeContract)).rejects.toThrow('RPC error');
		});

		it('throws when allowance check fails for LST', async () => {
			mockReadContract.mockRejectedValue(new Error('Network error'));

			const { getOpenBorrowSteps } = await import('#lib/internals/recipes/openBorrow.js');

			const wstethRequest = { ...ethRequest, branchId: 1 as BranchId };

			await expect(getOpenBorrowSteps(wstethRequest)).rejects.toThrow('Network error');
		});

		it('throws when approval transaction fails', async () => {
			// First call: allowance check returns 0 (needs approval)
			mockReadContract.mockResolvedValue(0n);
			mockWriteContract.mockRejectedValue(new Error('Approval denied'));

			const { getOpenBorrowSteps } = await import('#lib/internals/recipes/openBorrow.js');

			const wstethRequest = { ...ethRequest, branchId: 1 as BranchId };
			const steps = await getOpenBorrowSteps(wstethRequest);

			expect(steps[0]!.id).toBe('approve');
			await expect(steps[0]!.send(writeContract)).rejects.toThrow('Approval denied');
		});

		// A reverted or timed-out approval is no longer the step's concern —
		// receipt handling moved to the transaction context, covered in
		// tests/integration/flowContext-retry.test.ts ('fails the flow when a
		// newly submitted transaction mines reverted').
	});

	describe('edge cases', () => {
		it('handles zero collateral amount', async () => {
			const request: OpenBorrowRequest = {
				recipeId: 'openBorrow',
				account: MOCK_ACCOUNT,
				branchId: 0,
				collateralAmount: 0n,
				borrowAmount: 2000000000000000000000n,
				interestRate: 50000000000000000n,
				maxUpfrontFee: 100000000000000000000n
			};

			mockReadContract
				.mockResolvedValueOnce(100n)
				.mockResolvedValueOnce([123n])
				.mockResolvedValueOnce([50n, 75n]);

			const { getOpenBorrowSteps } = await import('#lib/internals/recipes/openBorrow.js');

			const steps = await getOpenBorrowSteps(request);
			await steps[0]!.send(writeContract);

			// Should still include gas compensation in value
			const ETH_GAS_COMPENSATION = 37500000000000000n;
			expect(mockWriteContract).toHaveBeenCalledWith(
				expect.objectContaining({
					value: ETH_GAS_COMPENSATION
				})
			);
		});

		it('handles very large collateral amounts', async () => {
			const largeAmount = 1000000000000000000000000n; // 1M tokens

			const request: OpenBorrowRequest = {
				recipeId: 'openBorrow',
				account: MOCK_ACCOUNT,
				branchId: 1,
				collateralAmount: largeAmount,
				borrowAmount: 2000000000000000000000n,
				interestRate: 50000000000000000n,
				maxUpfrontFee: 100000000000000000000n
			};

			// Insufficient allowance
			mockReadContract.mockResolvedValueOnce(0n);

			const { getOpenBorrowSteps } = await import('#lib/internals/recipes/openBorrow.js');

			const steps = await getOpenBorrowSteps(request);

			expect(steps.length).toBe(2);
			expect(steps[0]!.id).toBe('approve');
		});

		it('handles minimum interest rate', async () => {
			const request: OpenBorrowRequest = {
				recipeId: 'openBorrow',
				account: MOCK_ACCOUNT,
				branchId: 0,
				collateralAmount: 1000000000000000000n,
				borrowAmount: 2000000000000000000000n,
				interestRate: 5000000000000000n, // 0.5% - minimum
				maxUpfrontFee: 100000000000000000000n
			};

			mockReadContract
				.mockResolvedValueOnce(100n)
				.mockResolvedValueOnce([123n])
				.mockResolvedValueOnce([50n, 75n]);

			const { getOpenBorrowSteps } = await import('#lib/internals/recipes/openBorrow.js');

			const steps = await getOpenBorrowSteps(request);
			await steps[0]!.send(writeContract);

			const call = mockWriteContract.mock.calls[0]![0];
			expect(call.args[0].annualInterestRate).toBe(5000000000000000n);
		});

		it('handles maximum interest rate', async () => {
			const request: OpenBorrowRequest = {
				recipeId: 'openBorrow',
				account: MOCK_ACCOUNT,
				branchId: 0,
				collateralAmount: 1000000000000000000n,
				borrowAmount: 2000000000000000000000n,
				interestRate: 2500000000000000000n, // 250%
				maxUpfrontFee: 100000000000000000000n
			};

			mockReadContract
				.mockResolvedValueOnce(100n)
				.mockResolvedValueOnce([123n])
				.mockResolvedValueOnce([50n, 75n]);

			const { getOpenBorrowSteps } = await import('#lib/internals/recipes/openBorrow.js');

			const steps = await getOpenBorrowSteps(request);
			await steps[0]!.send(writeContract);

			const call = mockWriteContract.mock.calls[0]![0];
			expect(call.args[0].annualInterestRate).toBe(2500000000000000000n);
		});

		it('handles empty sorted troves list', async () => {
			const request: OpenBorrowRequest = {
				recipeId: 'openBorrow',
				account: MOCK_ACCOUNT,
				branchId: 0,
				collateralAmount: 1000000000000000000n,
				borrowAmount: 2000000000000000000000n,
				interestRate: 50000000000000000n,
				maxUpfrontFee: 100000000000000000000n
			};

			mockReadContract
				.mockResolvedValueOnce(0n) // getSize - empty list
				.mockResolvedValueOnce([0n]) // getApproxHint
				.mockResolvedValueOnce([0n, 0n]); // findInsertPosition

			const { getOpenBorrowSteps } = await import('#lib/internals/recipes/openBorrow.js');

			const steps = await getOpenBorrowSteps(request);
			await steps[0]!.send(writeContract);

			// Should still work with zero hints
			const call = mockWriteContract.mock.calls[0]![0];
			expect(call.args[0].upperHint).toBe(0n);
			expect(call.args[0].lowerHint).toBe(0n);
		});

		it('handles all branch types consistently', async () => {
			const branches = [0, 1, 2] as BranchId[];
			const expectedSymbols = ['ETH', 'WSTETH', 'RETH'];

			for (let i = 0; i < branches.length; i++) {
				vi.resetModules();

				// Re-setup mocks after reset
				mockReadContract = vi.fn();
				mockWriteContract = vi.fn().mockResolvedValue(MOCK_TX_HASH);
				writeContract = standInWriteContract(mockWriteContract);
				mockWaitForTransactionReceipt = vi.fn().mockResolvedValue({ status: 'success' });

				vi.doMock('viem/actions', async (importOriginal) => ({
					...(await importOriginal<typeof import('viem/actions')>()),
					waitForTransactionReceipt: mockWaitForTransactionReceipt
				}));
				vi.doMock('@wagmi/core', () => ({
					readContract: mockReadContract,
					getBlockNumber: vi.fn().mockResolvedValue(0n)
				}));

				vi.doMock('#lib/internals/web3/index.js', () => ({
					wagmiConfig: { chains: [], getClient: () => ({}) },
					...placeholderContracts()
				}));

				mockOwnerIndex();

				// Mock allowance for LST branches
				if (branches[i] !== 0) {
					mockReadContract.mockResolvedValueOnce(2000000000000000000n); // sufficient allowance
				}

				// Mock hint helpers
				mockReadContract
					.mockResolvedValueOnce(100n)
					.mockResolvedValueOnce([123n])
					.mockResolvedValueOnce([50n, 75n]);

				const { openBorrowRecipe } = await import('#lib/internals/recipes/openBorrow.js');

				const request: OpenBorrowRequest = {
					recipeId: 'openBorrow',
					account: MOCK_ACCOUNT,
					branchId: branches[i]!,
					collateralAmount: 1000000000000000000n,
					borrowAmount: 2000000000000000000000n,
					interestRate: 50000000000000000n,
					maxUpfrontFee: 100000000000000000000n
				};

				expect(openBorrowRecipe.getSuccessMessage(request)).toContain(expectedSymbols[i]);
			}
		});
	});

	describe('approval edge cases', () => {
		const wstethRequest: OpenBorrowRequest = {
			recipeId: 'openBorrow',
			account: MOCK_ACCOUNT,
			branchId: 1,
			collateralAmount: 1000000000000000000n,
			borrowAmount: 2000000000000000000000n,
			interestRate: 50000000000000000n,
			maxUpfrontFee: 100000000000000000000n
		};

		it('requires approval when allowance is 1 wei less than needed', async () => {
			// 1 wei less than collateralAmount
			mockReadContract.mockResolvedValue(999999999999999999n);

			const { getOpenBorrowSteps } = await import('#lib/internals/recipes/openBorrow.js');

			const steps = await getOpenBorrowSteps(wstethRequest);

			expect(steps.length).toBe(2);
			expect(steps[0]!.id).toBe('approve');
		});

		it('handles max uint256 allowance', async () => {
			// Max uint256 - infinite approval
			const maxUint256 =
				115792089237316195423570985008687907853269984665640564039457584007913129639935n;
			mockReadContract.mockResolvedValue(maxUint256);

			const { getOpenBorrowSteps } = await import('#lib/internals/recipes/openBorrow.js');

			const steps = await getOpenBorrowSteps(wstethRequest);

			// Should skip approval
			expect(steps.length).toBe(1);
			expect(steps[0]!.id).toBe('openTrove');
		});
	});

	describe('interest-rate delegation (batchManager)', () => {
		const ZERO = '0x0000000000000000000000000000000000000000';
		const DELEGATE = '0xde1e6a7ede1e6a7ede1e6a7ede1e6a7ede1e6a7e' as const;

		// The batch's current rate, which BorrowerOperations inserts the trove at
		const BATCH_RATE = 70000000000000000n;

		beforeEach(() => {
			mockReadContract.mockImplementation(async (_config, { functionName }) => {
				if (functionName === 'getLatestBatchData') return { annualInterestRate: BATCH_RATE };
				if (functionName === 'getSize') return 100n;
				if (functionName === 'getApproxHint') return [123n];
				if (functionName === 'findInsertPosition') return [50n, 75n];
				throw new Error(`unexpected read: ${functionName}`);
			});
		});

		it('seeds the insertion hints with the batch’s rate, not the one on the form', async () => {
			const { getOpenBorrowSteps } = await import('#lib/internals/recipes/openBorrow.js');
			const steps = await getOpenBorrowSteps({
				recipeId: 'openBorrow',
				account: MOCK_ACCOUNT,
				branchId: 0,
				collateralAmount: 1000000000000000000n,
				borrowAmount: 2000000000000000000000n,
				interestRate: 50000000000000000n, // 5%, the form's
				maxUpfrontFee: 100000000000000000000n,
				batchManager: DELEGATE
			});
			await steps[0]!.send(writeContract);

			const readOf = (name: string) =>
				mockReadContract.mock.calls.map(([, call]) => call).find((c) => c.functionName === name);
			// getApproxHint(branch, rate, trials, seed); findInsertPosition(rate, prev, next)
			expect(readOf('getApproxHint').args[1]).toBe(BATCH_RATE);
			expect(readOf('findInsertPosition').args[0]).toBe(BATCH_RATE);
		});

		it('passes the delegate as batchManager and forces annualInterestRate 0', async () => {
			const { getOpenBorrowSteps } = await import('#lib/internals/recipes/openBorrow.js');

			const request: OpenBorrowRequest = {
				recipeId: 'openBorrow',
				account: MOCK_ACCOUNT,
				branchId: 0,
				collateralAmount: 1000000000000000000n,
				borrowAmount: 2000000000000000000000n,
				interestRate: 50000000000000000n, // 5% — must be overridden to 0
				maxUpfrontFee: 100000000000000000000n,
				batchManager: DELEGATE
			};

			const steps = await getOpenBorrowSteps(request);
			await steps[0]!.send(writeContract);

			const call = mockWriteContract.mock.calls[0]![0];
			expect(call.args[0].batchManager).toBe(DELEGATE);
			expect(call.args[0].annualInterestRate).toBe(0n);
		});

		it('uses zero batchManager and the manual rate when not delegating', async () => {
			const { getOpenBorrowSteps } = await import('#lib/internals/recipes/openBorrow.js');

			const request: OpenBorrowRequest = {
				recipeId: 'openBorrow',
				account: MOCK_ACCOUNT,
				branchId: 0,
				collateralAmount: 1000000000000000000n,
				borrowAmount: 2000000000000000000000n,
				interestRate: 50000000000000000n,
				maxUpfrontFee: 100000000000000000000n
			};

			const steps = await getOpenBorrowSteps(request);
			await steps[0]!.send(writeContract);

			const call = mockWriteContract.mock.calls[0]![0];
			expect(call.args[0].batchManager).toBe(ZERO);
			expect(call.args[0].annualInterestRate).toBe(50000000000000000n);
		});
	});
});

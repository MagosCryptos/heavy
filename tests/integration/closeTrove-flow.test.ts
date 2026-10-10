import { describe, it, expect, beforeEach, vi, afterEach } from 'vitest';
import type { CloseTroveRequest } from '#lib/transactions/types.js';
import type { BranchId } from '#lib/types/index.js';

// Mock addresses
const MOCK_ACCOUNT = '0x1234567890123456789012345678901234567890' as const;
const MOCK_TX_HASH =
	'0xabcdef1234567890abcdef1234567890abcdef1234567890abcdef1234567890' as `0x${string}`;
const MOCK_TROVE_ID = '12345';

// Mock result of TroveManager.getLatestTroveData() — the close flow approves
// against entireDebt (recorded debt + accrued interest), not the stale
// Troves.debt tuple.
function createMockTroveData(debt: bigint, coll: bigint = 1000000000000000000n) {
	return {
		entireDebt: debt,
		entireColl: coll,
		redistBoldDebtGain: 0n,
		redistCollGain: 0n,
		accruedInterest: 0n,
		recordedDebt: debt,
		annualInterestRate: 50000000000000000n, // 5%
		weightedRecordedDebt: 0n,
		accruedBatchManagementFee: 0n,
		lastInterestRateAdjTime: 0n
	};
}

// Approval covers entireDebt + 10% headroom (see closeTrove flow).
function approvalNeeded(debt: bigint): bigint {
	return debt + debt / 10n;
}

// Mock wagmi functions
let mockReadContract: ReturnType<typeof vi.fn>;
let mockWriteContract: ReturnType<typeof vi.fn>;
let mockIsZapperTroveReceiver: ReturnType<typeof vi.fn>;
let mockWaitForTransactionReceipt: ReturnType<typeof vi.fn>;

describe('CloseTrove Flow Integration', () => {
	beforeEach(async () => {
		vi.clearAllMocks();
		vi.resetModules();

		// Reset mock functions
		mockReadContract = vi.fn();
		mockWriteContract = vi.fn().mockResolvedValue(MOCK_TX_HASH);
		mockIsZapperTroveReceiver = vi.fn().mockResolvedValue(true);
		mockWaitForTransactionReceipt = vi.fn().mockResolvedValue({ status: 'success' });

		// Mock wagmi
		// Ownership is asserted by every trove flow before it builds steps (see
		// assertTroveOwner). These tests cover step composition, so stub it to a
		// pass — tests/unit/transactions/troveOwnership.test.ts covers the assert
		// itself and the fact that each flow calls it.
		vi.doMock('#lib/transactions/troveData.js', async (importOriginal) => ({
			...(await importOriginal<typeof import('#lib/transactions/troveData.js')>()),
			assertTroveOwner: vi.fn().mockResolvedValue(undefined),
			// The ETH zapper is the receiver of the troves it opened
			isZapperTroveReceiver: mockIsZapperTroveReceiver
		}));

		vi.doMock('@wagmi/core', () => ({
			readContract: mockReadContract,
			writeContract: mockWriteContract,
			// sendChecked simulates every write first; these pass it through
			simulateContract: vi.fn().mockResolvedValue({ result: undefined, request: {} }),
			getBlockNumber: vi.fn().mockResolvedValue(0n),
			waitForTransactionReceipt: mockWaitForTransactionReceipt
		}));

		// Mock web3 module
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

	describe('getCloseTroveSteps', () => {
		describe('debt reading', () => {
			const baseRequest: CloseTroveRequest = {
				flowId: 'closeTrove',
				account: MOCK_ACCOUNT,
				branchId: 0,
				troveId: MOCK_TROVE_ID
			};

			it('reads live trove data from TroveManager', async () => {
				const mockDebt = 2000000000000000000000n; // 2000 BOLD
				mockReadContract
					.mockResolvedValueOnce(createMockTroveData(mockDebt)) // getLatestTroveData call
					.mockResolvedValueOnce(mockDebt * 2n); // allowance (sufficient)

				const { getCloseTroveSteps } = await import('#lib/transactions/flows/closeTrove.js');

				await getCloseTroveSteps(baseRequest);

				expect(mockReadContract).toHaveBeenCalledWith(
					expect.anything(),
					expect.objectContaining({
						functionName: 'getLatestTroveData',
						args: [BigInt(MOCK_TROVE_ID)]
					})
				);
			});

			it('converts troveId string to bigint', async () => {
				const mockDebt = 1000000000000000000000n;
				mockReadContract
					.mockResolvedValueOnce(createMockTroveData(mockDebt))
					.mockResolvedValueOnce(mockDebt * 2n);

				const { getCloseTroveSteps } = await import('#lib/transactions/flows/closeTrove.js');

				const request = { ...baseRequest, troveId: '99999999999' };
				await getCloseTroveSteps(request);

				expect(mockReadContract).toHaveBeenCalledWith(
					expect.anything(),
					expect.objectContaining({
						args: [BigInt('99999999999')]
					})
				);
			});

			it('uses debt from trove data for approval check', async () => {
				const mockDebt = 5000000000000000000000n; // 5000 BOLD
				mockReadContract
					.mockResolvedValueOnce(createMockTroveData(mockDebt)) // Troves
					.mockResolvedValueOnce(0n); // allowance (insufficient)

				const { getCloseTroveSteps } = await import('#lib/transactions/flows/closeTrove.js');

				const steps = await getCloseTroveSteps(baseRequest);

				// Should have approval step because allowance is 0
				expect(steps.length).toBe(2);
				expect(steps[0].id).toBe('approveBold');
			});
		});

		describe('BOLD approval', () => {
			const baseRequest: CloseTroveRequest = {
				flowId: 'closeTrove',
				account: MOCK_ACCOUNT,
				branchId: 0,
				troveId: MOCK_TROVE_ID
			};

			it('requires approval when allowance is zero', async () => {
				const mockDebt = 2000000000000000000000n;
				mockReadContract
					.mockResolvedValueOnce(createMockTroveData(mockDebt))
					.mockResolvedValueOnce(0n); // No allowance

				const { getCloseTroveSteps } = await import('#lib/transactions/flows/closeTrove.js');

				const steps = await getCloseTroveSteps(baseRequest);

				expect(steps.length).toBe(2);
				expect(steps[0].id).toBe('approveBold');
				expect(steps[0].label).toBe('Approve BOLD');
				expect(steps[1].id).toBe('closeTrove');
				expect(steps[1].label).toBe('Close Position');
			});

			it('requires approval when allowance is less than debt', async () => {
				const mockDebt = 2000000000000000000000n;
				mockReadContract
					.mockResolvedValueOnce(createMockTroveData(mockDebt))
					.mockResolvedValueOnce(mockDebt - 1n); // 1 wei short

				const { getCloseTroveSteps } = await import('#lib/transactions/flows/closeTrove.js');

				const steps = await getCloseTroveSteps(baseRequest);

				expect(steps.length).toBe(2);
				expect(steps[0].id).toBe('approveBold');
			});

			it('skips approval when allowance covers debt plus buffer', async () => {
				const mockDebt = 2000000000000000000000n;
				mockReadContract
					.mockResolvedValueOnce(createMockTroveData(mockDebt))
					.mockResolvedValueOnce(approvalNeeded(mockDebt)); // Exactly debt + 10%

				const { getCloseTroveSteps } = await import('#lib/transactions/flows/closeTrove.js');

				const steps = await getCloseTroveSteps(baseRequest);

				expect(steps.length).toBe(1);
				expect(steps[0].id).toBe('closeTrove');
			});

			it('requires approval when allowance covers debt but not the buffer', async () => {
				const mockDebt = 2000000000000000000000n;
				mockReadContract
					.mockResolvedValueOnce(createMockTroveData(mockDebt))
					.mockResolvedValueOnce(mockDebt); // exact debt, no headroom for accrued interest

				const { getCloseTroveSteps } = await import('#lib/transactions/flows/closeTrove.js');

				const steps = await getCloseTroveSteps(baseRequest);

				expect(steps.length).toBe(2);
				expect(steps[0].id).toBe('approveBold');
			});

			it('skips approval when allowance exceeds debt', async () => {
				const mockDebt = 2000000000000000000000n;
				mockReadContract
					.mockResolvedValueOnce(createMockTroveData(mockDebt))
					.mockResolvedValueOnce(mockDebt * 2n); // Double the debt

				const { getCloseTroveSteps } = await import('#lib/transactions/flows/closeTrove.js');

				const steps = await getCloseTroveSteps(baseRequest);

				expect(steps.length).toBe(1);
				expect(steps[0].id).toBe('closeTrove');
			});

			it('skips approval with max uint256 allowance', async () => {
				const mockDebt = 2000000000000000000000n;
				const maxUint256 =
					115792089237316195423570985008687907853269984665640564039457584007913129639935n;
				mockReadContract
					.mockResolvedValueOnce(createMockTroveData(mockDebt))
					.mockResolvedValueOnce(maxUint256);

				const { getCloseTroveSteps } = await import('#lib/transactions/flows/closeTrove.js');

				const steps = await getCloseTroveSteps(baseRequest);

				expect(steps.length).toBe(1);
				expect(steps[0].id).toBe('closeTrove');
			});

			// closeTroveToRawETH pulls the BOLD with transferFrom, so the zapper is
			// the spender
			it('checks the allowance granted to the WETH zapper on the ETH branch', async () => {
				const mockDebt = 2000000000000000000000n;
				mockReadContract
					.mockResolvedValueOnce(createMockTroveData(mockDebt))
					.mockResolvedValueOnce(0n);

				const { getCloseTroveSteps } = await import('#lib/transactions/flows/closeTrove.js');

				const steps = await getCloseTroveSteps(baseRequest);

				expect(mockReadContract).toHaveBeenNthCalledWith(
					2,
					expect.anything(),
					expect.objectContaining({
						address: '0xBoldToken',
						functionName: 'allowance',
						args: [MOCK_ACCOUNT, '0xLeverageWETHZapper0']
					})
				);
				await steps[0].execute();
				expect(mockWriteContract.mock.calls[0][1]).toMatchObject({
					functionName: 'approve',
					args: ['0xLeverageWETHZapper0', approvalNeeded(mockDebt)]
				});
			});

			// BorrowerOperations burns the debt from the caller, so an approval
			// only costs the user a transaction
			it.each([1, 2] as const)('closes LST branch %i with no BOLD approval', async (branchId) => {
				mockReadContract.mockResolvedValue(0n);

				const { getCloseTroveSteps } = await import('#lib/transactions/flows/closeTrove.js');

				const steps = await getCloseTroveSteps({ ...baseRequest, branchId });

				expect(steps.map((step) => step.id)).toEqual(['closeTrove']);
				expect(mockReadContract).not.toHaveBeenCalledWith(
					expect.anything(),
					expect.objectContaining({ address: '0xBoldToken' })
				);
			});
		});

		describe('branch routing', () => {
			it('returns single close step for ETH when approved', async () => {
				const mockDebt = 1000000000000000000000n;
				mockReadContract
					.mockResolvedValueOnce(createMockTroveData(mockDebt))
					.mockResolvedValueOnce(mockDebt * 2n);

				const { getCloseTroveSteps } = await import('#lib/transactions/flows/closeTrove.js');

				const request: CloseTroveRequest = {
					flowId: 'closeTrove',
					account: MOCK_ACCOUNT,
					branchId: 0,
					troveId: MOCK_TROVE_ID
				};

				const steps = await getCloseTroveSteps(request);

				expect(steps.length).toBe(1);
				expect(steps[0].id).toBe('closeTrove');
				expect(steps[0].label).toBe('Close Position');
			});

			it('returns single close step for WSTETH when approved', async () => {
				const mockDebt = 1000000000000000000000n;
				mockReadContract
					.mockResolvedValueOnce(createMockTroveData(mockDebt))
					.mockResolvedValueOnce(mockDebt * 2n);

				const { getCloseTroveSteps } = await import('#lib/transactions/flows/closeTrove.js');

				const request: CloseTroveRequest = {
					flowId: 'closeTrove',
					account: MOCK_ACCOUNT,
					branchId: 1,
					troveId: MOCK_TROVE_ID
				};

				const steps = await getCloseTroveSteps(request);

				expect(steps.length).toBe(1);
				expect(steps[0].id).toBe('closeTrove');
			});

			it('returns single close step for RETH when approved', async () => {
				const mockDebt = 1000000000000000000000n;
				mockReadContract
					.mockResolvedValueOnce(createMockTroveData(mockDebt))
					.mockResolvedValueOnce(mockDebt * 2n);

				const { getCloseTroveSteps } = await import('#lib/transactions/flows/closeTrove.js');

				const request: CloseTroveRequest = {
					flowId: 'closeTrove',
					account: MOCK_ACCOUNT,
					branchId: 2,
					troveId: MOCK_TROVE_ID
				};

				const steps = await getCloseTroveSteps(request);

				expect(steps.length).toBe(1);
				expect(steps[0].id).toBe('closeTrove');
			});
		});
	});

	describe('step execution', () => {
		describe('ETH branch', () => {
			const ethRequest: CloseTroveRequest = {
				flowId: 'closeTrove',
				account: MOCK_ACCOUNT,
				branchId: 0,
				troveId: MOCK_TROVE_ID
			};

			it('uses Zapper for ETH close', async () => {
				const mockDebt = 1000000000000000000000n;
				mockReadContract
					.mockResolvedValueOnce(createMockTroveData(mockDebt))
					.mockResolvedValueOnce(mockDebt * 2n);

				const { getCloseTroveSteps } = await import('#lib/transactions/flows/closeTrove.js');

				const steps = await getCloseTroveSteps(ethRequest);
				await steps[0].execute();

				expect(mockWriteContract).toHaveBeenCalledWith(
					expect.anything(),
					expect.objectContaining({
						functionName: 'closeTroveToRawETH'
					})
				);
			});

			it('closes on BorrowerOperations, with no approval, when the zapper is not the receiver', async () => {
				// The zapper refuses to close a trove it isn't the receiver of;
				// BorrowerOperations burns the BOLD itself and pays out WETH
				mockIsZapperTroveReceiver.mockResolvedValue(false);
				mockReadContract.mockResolvedValueOnce(createMockTroveData(1000000000000000000000n));

				const { getCloseTroveSteps } = await import('#lib/transactions/flows/closeTrove.js');

				const steps = await getCloseTroveSteps(ethRequest);
				expect(steps.map((s) => s.id)).toEqual(['closeTrove']);
				expect(steps[0].label).toBe('Close Position (collateral as WETH)');
				await steps[0].execute();

				expect(mockIsZapperTroveReceiver).toHaveBeenCalledWith(
					0,
					BigInt(MOCK_TROVE_ID),
					'0xLeverageWETHZapper0'
				);
				const call = mockWriteContract.mock.calls[0][1];
				expect(call.address).toBe('0xBorrowerOperations0');
				expect(call.functionName).toBe('closeTrove');
			});

			it('passes troveId to Zapper', async () => {
				const mockDebt = 1000000000000000000000n;
				mockReadContract
					.mockResolvedValueOnce(createMockTroveData(mockDebt))
					.mockResolvedValueOnce(mockDebt * 2n);

				const { getCloseTroveSteps } = await import('#lib/transactions/flows/closeTrove.js');

				const steps = await getCloseTroveSteps(ethRequest);
				await steps[0].execute();

				const call = mockWriteContract.mock.calls[0][1];
				expect(call.args[0]).toBe(BigInt(MOCK_TROVE_ID));
			});

			it('returns transaction hash', async () => {
				const mockDebt = 1000000000000000000000n;
				mockReadContract
					.mockResolvedValueOnce(createMockTroveData(mockDebt))
					.mockResolvedValueOnce(mockDebt * 2n);

				const { getCloseTroveSteps } = await import('#lib/transactions/flows/closeTrove.js');

				const steps = await getCloseTroveSteps(ethRequest);
				const result = await steps[0].execute();

				expect(result).toBe(MOCK_TX_HASH);
			});
		});

		describe('LST branches', () => {
			it('uses BorrowerOperations for WSTETH close', async () => {
				const mockDebt = 1000000000000000000000n;
				mockReadContract
					.mockResolvedValueOnce(createMockTroveData(mockDebt))
					.mockResolvedValueOnce(mockDebt * 2n);

				const { getCloseTroveSteps } = await import('#lib/transactions/flows/closeTrove.js');

				const request: CloseTroveRequest = {
					flowId: 'closeTrove',
					account: MOCK_ACCOUNT,
					branchId: 1,
					troveId: MOCK_TROVE_ID
				};

				const steps = await getCloseTroveSteps(request);
				await steps[0].execute();

				expect(mockWriteContract).toHaveBeenCalledWith(
					expect.anything(),
					expect.objectContaining({
						functionName: 'closeTrove'
					})
				);
			});

			it('uses BorrowerOperations for RETH close', async () => {
				const mockDebt = 1000000000000000000000n;
				mockReadContract
					.mockResolvedValueOnce(createMockTroveData(mockDebt))
					.mockResolvedValueOnce(mockDebt * 2n);

				const { getCloseTroveSteps } = await import('#lib/transactions/flows/closeTrove.js');

				const request: CloseTroveRequest = {
					flowId: 'closeTrove',
					account: MOCK_ACCOUNT,
					branchId: 2,
					troveId: MOCK_TROVE_ID
				};

				const steps = await getCloseTroveSteps(request);
				await steps[0].execute();

				expect(mockWriteContract).toHaveBeenCalledWith(
					expect.anything(),
					expect.objectContaining({
						functionName: 'closeTrove'
					})
				);
			});

			it('passes troveId to BorrowerOperations', async () => {
				const mockDebt = 1000000000000000000000n;
				mockReadContract
					.mockResolvedValueOnce(createMockTroveData(mockDebt))
					.mockResolvedValueOnce(mockDebt * 2n);

				const { getCloseTroveSteps } = await import('#lib/transactions/flows/closeTrove.js');

				const request: CloseTroveRequest = {
					flowId: 'closeTrove',
					account: MOCK_ACCOUNT,
					branchId: 1,
					troveId: '987654321'
				};

				const steps = await getCloseTroveSteps(request);
				await steps[0].execute();

				const call = mockWriteContract.mock.calls[0][1];
				expect(call.args[0]).toBe(BigInt('987654321'));
			});
		});

		describe('approval execution', () => {
			it('executes BOLD approval with debt amount', async () => {
				const mockDebt = 3000000000000000000000n; // 3000 BOLD
				mockReadContract
					.mockResolvedValueOnce(createMockTroveData(mockDebt))
					.mockResolvedValueOnce(0n); // No allowance

				const { getCloseTroveSteps } = await import('#lib/transactions/flows/closeTrove.js');

				const request: CloseTroveRequest = {
					flowId: 'closeTrove',
					account: MOCK_ACCOUNT,
					branchId: 0,
					troveId: MOCK_TROVE_ID
				};

				const steps = await getCloseTroveSteps(request);
				expect(steps[0].id).toBe('approveBold');

				await steps[0].execute();

				expect(mockWriteContract).toHaveBeenCalledWith(
					expect.anything(),
					expect.objectContaining({
						functionName: 'approve'
					})
				);
			});

			it('submits the approval without waiting for a receipt', async () => {
				const mockDebt = 1000000000000000000000n;
				mockReadContract
					.mockResolvedValueOnce(createMockTroveData(mockDebt))
					.mockResolvedValueOnce(0n);

				const { getCloseTroveSteps } = await import('#lib/transactions/flows/closeTrove.js');

				const request: CloseTroveRequest = {
					flowId: 'closeTrove',
					account: MOCK_ACCOUNT,
					branchId: 0,
					troveId: MOCK_TROVE_ID
				};

				const steps = await getCloseTroveSteps(request);
				await steps[0].execute();

				// A step only submits and returns — receipt handling belongs to the
				// transaction context, which resolves a Safe proposal hash first and
				// checks the receipt status (viem resolves on a mined revert).
				expect(mockWaitForTransactionReceipt).not.toHaveBeenCalled();
			});
		});
	});

	describe('flow definition', () => {
		const baseRequest: CloseTroveRequest = {
			flowId: 'closeTrove',
			account: MOCK_ACCOUNT,
			branchId: 0,
			troveId: MOCK_TROVE_ID
		};

		it('returns correct title', async () => {
			const { getCloseTroveFlowDefinition } = await import('#lib/transactions/flows/closeTrove.js');

			const flowDef = getCloseTroveFlowDefinition(baseRequest);

			expect(flowDef.title).toBe('Close Position');
		});

		it('returns correct success message for ETH', async () => {
			const { getCloseTroveFlowDefinition } = await import('#lib/transactions/flows/closeTrove.js');

			const flowDef = getCloseTroveFlowDefinition(baseRequest);

			expect(flowDef.getSuccessMessage()).toBe('Successfully closed your ETH position');
		});

		it('returns correct success message for WSTETH', async () => {
			const { getCloseTroveFlowDefinition } = await import('#lib/transactions/flows/closeTrove.js');

			const wstethRequest = { ...baseRequest, branchId: 1 as BranchId };
			const flowDef = getCloseTroveFlowDefinition(wstethRequest);

			expect(flowDef.getSuccessMessage()).toBe('Successfully closed your WSTETH position');
		});

		it('returns correct success message for RETH', async () => {
			const { getCloseTroveFlowDefinition } = await import('#lib/transactions/flows/closeTrove.js');

			const rethRequest = { ...baseRequest, branchId: 2 as BranchId };
			const flowDef = getCloseTroveFlowDefinition(rethRequest);

			expect(flowDef.getSuccessMessage()).toBe('Successfully closed your RETH position');
		});

		it('returns correct back link', async () => {
			const { getCloseTroveFlowDefinition } = await import('#lib/transactions/flows/closeTrove.js');

			const flowDef = getCloseTroveFlowDefinition(baseRequest);
			const backLink = flowDef.getBackLink();

			expect(backLink.path).toBe('loan/close/');
			expect(backLink.search).toBe(`?coll=0&trove=${MOCK_TROVE_ID}`);
			expect(backLink.label).toBe('Back to Loan');
		});

		it('returns correct success link', async () => {
			const { getCloseTroveFlowDefinition } = await import('#lib/transactions/flows/closeTrove.js');

			const flowDef = getCloseTroveFlowDefinition(baseRequest);
			const successLink = flowDef.getSuccessLink();

			expect(successLink.path).toBe('/');
			expect(successLink.label).toBe('View Dashboard');
		});

		it('getSteps returns function that returns promise', async () => {
			const mockDebt = 1000000000000000000000n;
			mockReadContract
				.mockResolvedValueOnce(createMockTroveData(mockDebt))
				.mockResolvedValueOnce(mockDebt * 2n);

			const { getCloseTroveFlowDefinition } = await import('#lib/transactions/flows/closeTrove.js');

			const flowDef = getCloseTroveFlowDefinition(baseRequest);

			expect(typeof flowDef.getSteps).toBe('function');
			// Must await the promise to avoid unhandled rejection
			const steps = await flowDef.getSteps();
			expect(Array.isArray(steps)).toBe(true);
		});
	});

	describe('error handling', () => {
		const baseRequest: CloseTroveRequest = {
			flowId: 'closeTrove',
			account: MOCK_ACCOUNT,
			branchId: 0,
			troveId: MOCK_TROVE_ID
		};

		it('throws when trove data fetch fails', async () => {
			mockReadContract.mockRejectedValueOnce(new Error('RPC error'));

			const { getCloseTroveSteps } = await import('#lib/transactions/flows/closeTrove.js');

			await expect(getCloseTroveSteps(baseRequest)).rejects.toThrow('RPC error');
		});

		it('throws when allowance check fails', async () => {
			const mockDebt = 1000000000000000000000n;
			mockReadContract
				.mockResolvedValueOnce(createMockTroveData(mockDebt))
				.mockRejectedValueOnce(new Error('Network error'));

			const { getCloseTroveSteps } = await import('#lib/transactions/flows/closeTrove.js');

			await expect(getCloseTroveSteps(baseRequest)).rejects.toThrow('Network error');
		});

		it('throws when approval transaction fails', async () => {
			const mockDebt = 1000000000000000000000n;
			mockReadContract
				.mockResolvedValueOnce(createMockTroveData(mockDebt))
				.mockResolvedValueOnce(0n);
			mockWriteContract.mockRejectedValueOnce(new Error('User rejected'));

			const { getCloseTroveSteps } = await import('#lib/transactions/flows/closeTrove.js');

			const steps = await getCloseTroveSteps(baseRequest);

			await expect(steps[0].execute()).rejects.toThrow('User rejected');
		});

		it('throws when close transaction fails', async () => {
			const mockDebt = 1000000000000000000000n;
			mockReadContract
				.mockResolvedValueOnce(createMockTroveData(mockDebt))
				.mockResolvedValueOnce(mockDebt * 2n); // Sufficient allowance
			mockWriteContract.mockRejectedValueOnce(new Error('Transaction reverted'));

			const { getCloseTroveSteps } = await import('#lib/transactions/flows/closeTrove.js');

			const steps = await getCloseTroveSteps(baseRequest);

			await expect(steps[0].execute()).rejects.toThrow('Transaction reverted');
		});

		it('throws when close fails after successful approval', async () => {
			const mockDebt = 1000000000000000000000n;
			mockReadContract
				.mockResolvedValueOnce(createMockTroveData(mockDebt))
				.mockResolvedValueOnce(0n);
			mockWriteContract
				.mockResolvedValueOnce(MOCK_TX_HASH) // Approval succeeds
				.mockRejectedValueOnce(new Error('Close failed')); // Close fails

			const { getCloseTroveSteps } = await import('#lib/transactions/flows/closeTrove.js');

			const steps = await getCloseTroveSteps(baseRequest);

			// Approval succeeds
			await steps[0].execute();

			// Close fails
			await expect(steps[1].execute()).rejects.toThrow('Close failed');
		});

		// A reverted or timed-out approval is no longer the step's concern —
		// receipt handling moved to the transaction context, covered in
		// tests/integration/txContext-retry.test.ts ('fails the flow when a
		// newly submitted transaction mines reverted').
	});

	describe('edge cases', () => {
		const baseRequest: CloseTroveRequest = {
			flowId: 'closeTrove',
			account: MOCK_ACCOUNT,
			branchId: 0,
			troveId: MOCK_TROVE_ID
		};

		it('handles zero debt trove', async () => {
			mockReadContract.mockResolvedValueOnce(createMockTroveData(0n)).mockResolvedValueOnce(0n); // No allowance needed for 0 debt

			const { getCloseTroveSteps } = await import('#lib/transactions/flows/closeTrove.js');

			const steps = await getCloseTroveSteps(baseRequest);

			// With 0 debt, allowance of 0 is sufficient
			expect(steps.length).toBe(1);
			expect(steps[0].id).toBe('closeTrove');
		});

		it('handles very large debt', async () => {
			const largeDebt = 1000000000000000000000000000n; // 1 billion BOLD
			mockReadContract
				.mockResolvedValueOnce(createMockTroveData(largeDebt))
				.mockResolvedValueOnce(0n);

			const { getCloseTroveSteps } = await import('#lib/transactions/flows/closeTrove.js');

			const steps = await getCloseTroveSteps(baseRequest);

			expect(steps.length).toBe(2);
			expect(steps[0].id).toBe('approveBold');
		});

		it('handles very large trove ID', async () => {
			const mockDebt = 1000000000000000000000n;
			mockReadContract
				.mockResolvedValueOnce(createMockTroveData(mockDebt))
				.mockResolvedValueOnce(mockDebt * 2n);

			const { getCloseTroveSteps } = await import('#lib/transactions/flows/closeTrove.js');

			const request = {
				...baseRequest,
				troveId: '115792089237316195423570985008687907853269984665640564039457584007913129639935'
			};

			const steps = await getCloseTroveSteps(request);
			await steps[0].execute();

			const call = mockWriteContract.mock.calls[0][1];
			expect(call.args[0]).toBe(BigInt(request.troveId));
		});

		it('uses Zapper for ETH branch', async () => {
			const mockDebt = 1000000000000000000000n;
			mockReadContract
				.mockResolvedValueOnce(createMockTroveData(mockDebt))
				.mockResolvedValueOnce(mockDebt * 2n);

			const { getCloseTroveSteps } = await import('#lib/transactions/flows/closeTrove.js');

			const request: CloseTroveRequest = {
				flowId: 'closeTrove',
				account: MOCK_ACCOUNT,
				branchId: 0,
				troveId: MOCK_TROVE_ID
			};

			const steps = await getCloseTroveSteps(request);
			await steps[0].execute();

			expect(mockWriteContract).toHaveBeenCalledWith(
				expect.anything(),
				expect.objectContaining({
					functionName: 'closeTroveToRawETH'
				})
			);
		});

		it('uses BorrowerOperations for WSTETH branch', async () => {
			const mockDebt = 1000000000000000000000n;
			mockReadContract
				.mockResolvedValueOnce(createMockTroveData(mockDebt))
				.mockResolvedValueOnce(mockDebt * 2n);

			const { getCloseTroveSteps } = await import('#lib/transactions/flows/closeTrove.js');

			const request: CloseTroveRequest = {
				flowId: 'closeTrove',
				account: MOCK_ACCOUNT,
				branchId: 1,
				troveId: MOCK_TROVE_ID
			};

			const steps = await getCloseTroveSteps(request);
			await steps[0].execute();

			expect(mockWriteContract).toHaveBeenCalledWith(
				expect.anything(),
				expect.objectContaining({
					functionName: 'closeTrove'
				})
			);
		});

		it('uses BorrowerOperations for RETH branch', async () => {
			const mockDebt = 1000000000000000000000n;
			mockReadContract
				.mockResolvedValueOnce(createMockTroveData(mockDebt))
				.mockResolvedValueOnce(mockDebt * 2n);

			const { getCloseTroveSteps } = await import('#lib/transactions/flows/closeTrove.js');

			const request: CloseTroveRequest = {
				flowId: 'closeTrove',
				account: MOCK_ACCOUNT,
				branchId: 2,
				troveId: MOCK_TROVE_ID
			};

			const steps = await getCloseTroveSteps(request);
			await steps[0].execute();

			expect(mockWriteContract).toHaveBeenCalledWith(
				expect.anything(),
				expect.objectContaining({
					functionName: 'closeTrove'
				})
			);
		});

		it('reads debt regardless of trove status', async () => {
			const mockDebt = 1000000000000000000000n;
			mockReadContract
				.mockResolvedValueOnce(createMockTroveData(mockDebt))
				.mockResolvedValueOnce(mockDebt * 2n);

			const { getCloseTroveSteps } = await import('#lib/transactions/flows/closeTrove.js');

			// Should still read debt regardless of status
			const steps = await getCloseTroveSteps(baseRequest);
			expect(steps.length).toBe(1);
			expect(steps[0].id).toBe('closeTrove');
		});

		it('reads entireDebt via getLatestTroveData then checks allowance', async () => {
			const mockDebt = 999888777666555444333n;
			mockReadContract
				.mockResolvedValueOnce(createMockTroveData(mockDebt))
				.mockResolvedValueOnce(0n); // Insufficient allowance

			const { getCloseTroveSteps } = await import('#lib/transactions/flows/closeTrove.js');

			await getCloseTroveSteps(baseRequest);

			// One read for getLatestTroveData, one for the allowance check
			expect(mockReadContract).toHaveBeenCalledTimes(2);
		});
	});

	describe('approval amount', () => {
		const baseRequest: CloseTroveRequest = {
			flowId: 'closeTrove',
			account: MOCK_ACCOUNT,
			branchId: 0,
			troveId: MOCK_TROVE_ID
		};

		it('approves for entireDebt plus a 10% buffer', async () => {
			const specificDebt = 12345678901234567890123n;
			mockReadContract
				.mockResolvedValueOnce(createMockTroveData(specificDebt))
				.mockResolvedValueOnce(0n);

			const { getCloseTroveSteps } = await import('#lib/transactions/flows/closeTrove.js');

			const steps = await getCloseTroveSteps(baseRequest);
			expect(steps[0].id).toBe('approveBold');

			await steps[0].execute();

			// approveBold -> writeContract(approve, [spender, amount])
			const call = mockWriteContract.mock.calls[0][1];
			expect(call.functionName).toBe('approve');
			expect(call.args[0]).toBe('0xLeverageWETHZapper0');
			expect(call.args[1]).toBe(approvalNeeded(specificDebt));
		});

		it('does not require approval when allowance covers debt plus buffer', async () => {
			const exactDebt = 1000000000000000000000n;
			mockReadContract
				.mockResolvedValueOnce(createMockTroveData(exactDebt))
				.mockResolvedValueOnce(approvalNeeded(exactDebt)); // Covers debt + 10%

			const { getCloseTroveSteps } = await import('#lib/transactions/flows/closeTrove.js');

			const steps = await getCloseTroveSteps(baseRequest);

			expect(steps.length).toBe(1);
			expect(steps[0].id).toBe('closeTrove');
		});
	});
});

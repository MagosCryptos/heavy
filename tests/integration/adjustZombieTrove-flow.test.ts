import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import type { AdjustTroveRequest } from '#lib/transactions/types.js';
import type { BranchId } from '#lib/types/index.js';

const MOCK_ACCOUNT = '0x1234567890123456789012345678901234567890' as const;
const MOCK_TX_HASH =
	'0xabcdef1234567890abcdef1234567890abcdef1234567890abcdef1234567890' as `0x${string}`;
const MOCK_TROVE_ID = '12345';

// TroveManager.Status: 1 = active, 4 = zombie
const STATUS_ACTIVE = 1;
const STATUS_ZOMBIE = 4;

const UPPER_HINT = 111n;
const LOWER_HINT = 222n;
const TROVE_RATE = 55n * 10n ** 15n; // 5.5%

let mockReadContract: ReturnType<typeof vi.fn>;
let mockWriteContract: ReturnType<typeof vi.fn>;
let troveStatus: number;

function request(overrides: Partial<AdjustTroveRequest> = {}): AdjustTroveRequest {
	return {
		flowId: 'adjustTrove',
		account: MOCK_ACCOUNT,
		branchId: 0 as BranchId,
		troveId: MOCK_TROVE_ID,
		collateralChange: 10n ** 18n,
		debtChange: 0n,
		maxUpfrontFee: 100n * 10n ** 18n,
		...overrides
	};
}

async function execute(req: AdjustTroveRequest) {
	const { getAdjustTroveSteps } = await import('#lib/transactions/flows/adjustTrove.js');
	const steps = await getAdjustTroveSteps(req);
	await steps[steps.length - 1]!.execute();
	return mockWriteContract.mock.calls.at(-1)![1];
}

describe('AdjustTrove flow — zombie troves', () => {
	beforeEach(() => {
		vi.clearAllMocks();
		vi.resetModules();
		troveStatus = STATUS_ACTIVE;

		mockWriteContract = vi.fn().mockResolvedValue(MOCK_TX_HASH);
		mockReadContract = vi
			.fn()
			.mockImplementation(async (_config: unknown, params: { functionName: string }) => {
				switch (params.functionName) {
					case 'getTroveStatus':
						return troveStatus;
					case 'getLatestTroveData':
						return { entireDebt: 0n, entireColl: 0n, annualInterestRate: TROVE_RATE };
					case 'allowance':
						return 2n ** 255n; // approved, keep approval steps out of the way
					default:
						throw new Error(`unexpected read: ${params.functionName}`);
				}
			});

		// Ownership is asserted by every trove flow before it builds steps (see
		// assertTroveOwner). These tests cover step composition, so stub it to a
		// pass — tests/unit/transactions/troveOwnership.test.ts covers the assert
		// itself and the fact that each flow calls it.
		vi.doMock('#lib/transactions/troveData.js', async (importOriginal) => ({
			...(await importOriginal<typeof import('#lib/transactions/troveData.js')>()),
			assertTroveOwner: vi.fn().mockResolvedValue(undefined)
		}));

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

		vi.doMock('#lib/transactions/hints.js', () => ({
			getTroveOperationHints: vi.fn().mockResolvedValue({
				upperHint: UPPER_HINT,
				lowerHint: LOWER_HINT
			})
		}));
	});

	afterEach(() => {
		vi.resetModules();
	});

	describe('ETH branch', () => {
		it('uses the plain zapper entrypoint while the trove is active', async () => {
			const call = await execute(request());
			expect(call.functionName).toBe('adjustTroveWithRawETH');
		});

		it('switches to the zombie entrypoint once a redemption emptied the trove', async () => {
			// adjustTrove reverts TroveNotActive on a zombie; only
			// adjustZombieTrove re-enters it into SortedTroves.
			troveStatus = STATUS_ZOMBIE;

			const call = await execute(request());

			expect(call.functionName).toBe('adjustZombieTroveWithRawETH');
		});

		it('passes insertion hints on the zombie path', async () => {
			// A zombie was removed from SortedTroves, so re-entry needs a position
			troveStatus = STATUS_ZOMBIE;

			const call = await execute(request());

			expect(call.args[5]).toBe(UPPER_HINT);
			expect(call.args[6]).toBe(LOWER_HINT);
			expect(call.args[7]).toBe(request().maxUpfrontFee);
		});

		it('still sends the deposit as msg.value on the zombie path', async () => {
			troveStatus = STATUS_ZOMBIE;

			const call = await execute(request({ collateralChange: 3n * 10n ** 18n }));

			expect(call.value).toBe(3n * 10n ** 18n);
		});
	});

	describe('LST branch', () => {
		it('uses BorrowerOperations.adjustTrove while active', async () => {
			const call = await execute(request({ branchId: 1 as BranchId }));
			expect(call.functionName).toBe('adjustTrove');
			expect(call.address).toBe('0xBorrowerOperations1');
		});

		it('switches to BorrowerOperations.adjustZombieTrove for a zombie', async () => {
			troveStatus = STATUS_ZOMBIE;

			const call = await execute(request({ branchId: 1 as BranchId }));

			expect(call.functionName).toBe('adjustZombieTrove');
			expect(call.address).toBe('0xBorrowerOperations1');
			expect(call.args[5]).toBe(UPPER_HINT);
			expect(call.args[6]).toBe(LOWER_HINT);
		});
	});

	it('reads the status at execution time, not when the form was built', async () => {
		// A redemption can turn a trove zombie between rendering and signing, and
		// the two entrypoints are mutually exclusive on-chain.
		const { getAdjustTroveSteps } = await import('#lib/transactions/flows/adjustTrove.js');
		const steps = await getAdjustTroveSteps(request());

		troveStatus = STATUS_ZOMBIE; // redemption lands while the modal is open
		await steps[steps.length - 1]!.execute();

		expect(mockWriteContract.mock.calls.at(-1)![1].functionName).toBe(
			'adjustZombieTroveWithRawETH'
		);
	});
});

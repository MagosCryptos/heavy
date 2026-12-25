import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import type { WriteContract } from 'web3state-svelte';
import { zeroAddress } from 'viem';
import type { AdjustTroveRequest } from '#lib/internals/recipes/types.js';
import type { BranchId } from '#lib/types/index.js';
import { contractAddress, standInWriteContract, placeholderContracts } from '../mocks/realAbis.js';
import { succeeded } from 'web3state-svelte/testing/stand-ins';
import { testClient } from 'web3state-svelte/testing/stand-ins';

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
// What a step's `send` is handed here in place of the one its transaction would
// hand it: the call, checked against its ABI, goes to the test's mock
let writeContract: WriteContract;
let troveStatus: number;

function request(overrides: Partial<AdjustTroveRequest> = {}): AdjustTroveRequest {
	return {
		recipeId: 'adjustTrove',
		account: MOCK_ACCOUNT,
		branchId: 0 as BranchId,
		troveId: MOCK_TROVE_ID,
		collateralChange: 10n ** 18n,
		debtChange: 0n,
		maxUpfrontFee: 100n * 10n ** 18n,
		...overrides
	};
}

async function send(req: AdjustTroveRequest) {
	const { getAdjustTroveSteps } = await import('#lib/internals/recipes/adjustTrove.js');
	const steps = await getAdjustTroveSteps(req);
	await steps[steps.length - 1]!.send(writeContract);
	return mockWriteContract.mock.calls.at(-1)![0];
}

describe('AdjustTrove flow — zombie troves', () => {
	beforeEach(async () => {
		vi.clearAllMocks();
		vi.resetModules();
		troveStatus = STATUS_ACTIVE;

		mockWriteContract = vi.fn().mockResolvedValue(MOCK_TX_HASH);
		writeContract = standInWriteContract(mockWriteContract);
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

		vi.doMock('viem/actions', async (importOriginal) => ({
			...(await importOriginal<typeof import('viem/actions')>()),
			waitForTransactionReceipt: vi.fn().mockResolvedValue({ status: 'success' }),
			readContract: mockReadContract,
			// The add manager and the remove manager, who say whether the zapper
			// may pay in: the trove names neither
			multicall: async () => succeeded([zeroAddress, [zeroAddress, zeroAddress]]),
			getBlockNumber: vi.fn().mockResolvedValue(0n),
			getBlock: vi.fn().mockResolvedValue({
				number: 0n,
				hash: '0x0000000000000000000000000000000000000000000000000000000000000001'
			})
		}));

		vi.doMock('#lib/internals/web3/index.js', () => ({
			CHAIN_CONFIG: { id: 1, name: 'Ethereum' },
			wagmiConfig: { chains: [], getClient: () => testClient },
			...placeholderContracts()
		}));

		vi.doMock('#lib/internals/troves/hints.js', () => ({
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
			const call = await send(request());
			expect(call.functionName).toBe('adjustTroveWithRawETH');
		});

		it('switches to the zombie entrypoint once a redemption emptied the trove', async () => {
			// adjustTrove reverts TroveNotActive on a zombie; only
			// adjustZombieTrove re-enters it into SortedTroves.
			troveStatus = STATUS_ZOMBIE;

			const call = await send(request());

			expect(call.functionName).toBe('adjustZombieTroveWithRawETH');
		});

		it('passes insertion hints on the zombie path', async () => {
			// A zombie was removed from SortedTroves, so re-entry needs a position
			troveStatus = STATUS_ZOMBIE;

			const call = await send(request());

			expect(call.args[5]).toBe(UPPER_HINT);
			expect(call.args[6]).toBe(LOWER_HINT);
			expect(call.args[7]).toBe(request().maxUpfrontFee);
		});

		it('still sends the deposit as msg.value on the zombie path', async () => {
			troveStatus = STATUS_ZOMBIE;

			const call = await send(request({ collateralChange: 3n * 10n ** 18n }));

			expect(call.value).toBe(3n * 10n ** 18n);
		});
	});

	describe('LST branch', () => {
		it('uses BorrowerOperations.adjustTrove while active', async () => {
			const call = await send(request({ branchId: 1 as BranchId }));
			expect(call.functionName).toBe('adjustTrove');
			expect(call.address).toBe(contractAddress('BorrowerOperations', 1));
		});

		it('switches to BorrowerOperations.adjustZombieTrove for a zombie', async () => {
			troveStatus = STATUS_ZOMBIE;

			const call = await send(request({ branchId: 1 as BranchId }));

			expect(call.functionName).toBe('adjustZombieTrove');
			expect(call.address).toBe(contractAddress('BorrowerOperations', 1));
			expect(call.args[5]).toBe(UPPER_HINT);
			expect(call.args[6]).toBe(LOWER_HINT);
		});
	});

	it('reads the status at execution time, not when the form was built', async () => {
		// A redemption can turn a trove zombie between rendering and signing, and
		// the two entrypoints are mutually exclusive on-chain.
		const { getAdjustTroveSteps } = await import('#lib/internals/recipes/adjustTrove.js');
		const steps = await getAdjustTroveSteps(request());

		troveStatus = STATUS_ZOMBIE; // redemption lands while the modal is open
		await steps[steps.length - 1]!.send(writeContract);

		expect(mockWriteContract.mock.calls.at(-1)![0].functionName).toBe(
			'adjustZombieTroveWithRawETH'
		);
	});
});

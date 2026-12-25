import { describe, it, expect, beforeEach, vi, afterEach } from 'vitest';
import type { WriteContract } from '#lib/web3state/index.js';
import { zeroAddress } from 'viem';
import type { OpenLeverageRequest } from '#lib/internals/recipes/types.js';
import { contractAddress, standInWriteContract, placeholderContracts } from '../mocks/realAbis.js';

const ACCOUNT = '0x1234567890123456789012345678901234567890' as const;
const TX_HASH = `0x${'ab'.repeat(32)}` as const;
const ETH_GAS_COMPENSATION = 37500000000000000n;
const SYMBOLS = ['ETH', 'WSTETH', 'RETH'];
// The batch's current rate, which BorrowerOperations inserts a joining trove at
const BATCH_RATE = 70000000000000000n;

let mockReadContract: ReturnType<typeof vi.fn>;
let mockWriteContract: ReturnType<typeof vi.fn>;
// What a step's `send` is handed here in place of the one its transaction would
// hand it: the call, checked against its ABI, goes to the test's mock
let writeContract: WriteContract;
let mockFindFreeOwnerIndex: ReturnType<typeof vi.fn>;
// The BOLD that buys the flash-loaned collateral now
let boldNow: bigint;

const baseRequest: OpenLeverageRequest = {
	recipeId: 'openLeverage',
	account: ACCOUNT,
	branchId: 0,
	collateralAmount: 10n ** 18n, // 1 ETH deposit
	flashLoanAmount: 2n * 10n ** 18n,
	boldAmount: 5000n * 10n ** 18n,
	interestRate: 5n * 10n ** 16n, // 5%
	maxUpfrontFee: 10n ** 30n
};

describe('Open Leverage Flow', () => {
	beforeEach(async () => {
		vi.resetModules();

		mockReadContract = vi.fn(async (_config, { functionName }) => {
			if (functionName === 'allowance') return 10n ** 30n;
			if (functionName === 'getSize') return 100n;
			if (functionName === 'getApproxHint') return [123n, 0n, 0n];
			if (functionName === 'findInsertPosition') return [50n, 75n];
			if (functionName === 'getLatestBatchData') return { annualInterestRate: BATCH_RATE };
			if (functionName === 'quoteExactOutput') return boldNow;
			throw new Error(`unexpected read: ${functionName}`);
		});
		boldNow = 4998n * 10n ** 18n;
		mockWriteContract = vi.fn().mockResolvedValue(TX_HASH);
		writeContract = standInWriteContract(mockWriteContract);
		mockFindFreeOwnerIndex = vi.fn().mockResolvedValue(0);

		vi.doMock('viem/actions', async (importOriginal) => ({
			...(await importOriginal<typeof import('viem/actions')>()),
			readContract: mockReadContract,
			getBlockNumber: vi.fn().mockResolvedValue(0n),
			getBlock: vi.fn().mockResolvedValue({
				number: 0n,
				hash: '0x0000000000000000000000000000000000000000000000000000000000000001'
			})
		}));

		vi.doMock('#lib/internals/web3/index.js', () => ({
			CHAIN_CONFIG: { id: 1, name: 'Ethereum' },
			wagmiConfig: {},
			getBranch: (branchId: number) => ({ symbol: SYMBOLS[branchId] }),
			...placeholderContracts()
		}));

		vi.doMock('#lib/internals/troves/ownerIndex.js', () => ({
			findFreeOwnerIndex: mockFindFreeOwnerIndex
		}));
	});

	afterEach(() => {
		vi.resetModules();
	});

	async function open(request: OpenLeverageRequest) {
		const { getOpenLeverageSteps } = await import('#lib/internals/recipes/leverage.js');
		const steps = await getOpenLeverageSteps(request);
		await steps[steps.length - 1]!.send(writeContract);
		return mockWriteContract.mock.calls[0]![0];
	}

	// The flash loan and the BOLD are the DEX quote's: the open step can't be
	// retried once they revert, the approval before it can
	it('binds the open to its quote, and not the approval before it', async () => {
		mockReadContract.mockResolvedValueOnce(0n); // allowance
		const { getOpenLeverageSteps } = await import('#lib/internals/recipes/leverage.js');

		const steps = await getOpenLeverageSteps({ ...baseRequest, branchId: 2 });

		expect(steps.map((s) => [s.id, s.drops?.includes('quotes') === true])).toEqual([
			['approveColl', false],
			['openLeveragedTrove', true]
		]);
	});

	it('asks the wallet for no open whose quote the exchange has moved on from', async () => {
		boldNow = 4970n * 10n ** 18n;

		await expect(open(baseRequest)).rejects.toMatchObject({ name: 'Web3TermsMovedError' });

		expect(mockWriteContract).not.toHaveBeenCalled();
	});

	it('approves exactly the collateral to the branch’s LST zapper, which pulls it', async () => {
		mockReadContract.mockResolvedValueOnce(0n); // allowance
		const { getOpenLeverageSteps } = await import('#lib/internals/recipes/leverage.js');

		const steps = await getOpenLeverageSteps({ ...baseRequest, branchId: 2 });
		await steps[0]!.send(writeContract);

		expect(mockReadContract.mock.calls[0]![1]).toMatchObject({
			address: contractAddress('CollToken', 2),
			functionName: 'allowance',
			args: [ACCOUNT, contractAddress('LeverageLSTZapper', 2)]
		});
		expect(mockWriteContract.mock.calls[0]![0]).toMatchObject({
			address: contractAddress('CollToken', 2),
			functionName: 'approve',
			args: [contractAddress('LeverageLSTZapper', 2), baseRequest.collateralAmount]
		});
	});

	it('opens at the first index the account has never used', async () => {
		// A plain borrow on this branch already took index 0, through the same
		// zapper, so starting there reverts with TroveExists
		mockFindFreeOwnerIndex.mockResolvedValue(1);

		const call = await open(baseRequest);

		expect(mockFindFreeOwnerIndex).toHaveBeenCalledWith(
			0,
			contractAddress('LeverageWETHZapper', 0),
			ACCOUNT
		);
		expect(call.args[0].ownerIndex).toBe(1n);
	});

	it('sends the deposit plus gas compensation as value on the ETH branch', async () => {
		const call = await open(baseRequest);

		expect(call.address).toBe(contractAddress('LeverageWETHZapper', 0));
		expect(call.functionName).toBe('openLeveragedTroveWithRawETH');
		expect(call.value).toBe(baseRequest.collateralAmount + ETH_GAS_COMPENSATION);
		expect(call.args[0]).toMatchObject({
			owner: ACCOUNT,
			collAmount: baseRequest.collateralAmount,
			flashLoanAmount: baseRequest.flashLoanAmount,
			boldAmount: baseRequest.boldAmount,
			upperHint: 50n,
			lowerHint: 75n,
			annualInterestRate: baseRequest.interestRate,
			maxUpfrontFee: baseRequest.maxUpfrontFee
		});
	});

	it('sends only the gas compensation as value on an LST branch', async () => {
		const call = await open({ ...baseRequest, branchId: 1 });

		expect(call.address).toBe(contractAddress('LeverageLSTZapper', 1));
		expect(call.value).toBe(ETH_GAS_COMPENSATION);
		expect(mockFindFreeOwnerIndex).toHaveBeenCalledWith(
			1,
			contractAddress('LeverageLSTZapper', 1),
			ACCOUNT
		);
	});

	// These are whom the zapper lets act for the owner. It makes itself the
	// loan's manager at BorrowerOperations whatever they say, which is what a
	// later lever or close needs; with itself named here, nobody but the owner
	// could add collateral or repay (simulated on mainnet, 2026-12-21)
	it('names no manager, as a borrow does, so anyone may top the loan up', async () => {
		const call = await open(baseRequest);

		expect(call.args[0]).toMatchObject({
			addManager: zeroAddress,
			removeManager: zeroAddress,
			receiver: zeroAddress
		});
	});

	it('seeds the insertion hints with the batch’s rate when delegating, the form’s otherwise', async () => {
		const manager = '0x00000000000000000000000000000000000000b1' as const;
		const hintRates = () =>
			mockReadContract.mock.calls
				.map(([, call]) => call)
				.filter((call) => call.functionName === 'findInsertPosition')
				.map((call) => call.args[0]);

		await open({ ...baseRequest, batchManager: manager });
		expect(hintRates()).toEqual([BATCH_RATE]);

		mockReadContract.mockClear();
		await open(baseRequest);
		expect(hintRates()).toEqual([baseRequest.interestRate]);
	});

	it('zeroes the rate when delegating to a batch manager', async () => {
		const manager = '0x00000000000000000000000000000000000000b1' as const;

		const call = await open({ ...baseRequest, batchManager: manager });

		expect(call.args[0]).toMatchObject({ annualInterestRate: 0n, batchManager: manager });
	});
});

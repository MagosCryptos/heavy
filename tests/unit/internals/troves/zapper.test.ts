import { describe, it, expect, beforeEach, vi, afterEach } from 'vitest';
import { aBlockLater } from '#lib/web3state/testing.svelte.js';

const OWNER = '0x1111111111111111111111111111111111111111' as const;
const ZERO = '0x0000000000000000000000000000000000000000' as const;
const TROVE_ID = '12345';
const SYMBOLS = ['ETH', 'WSTETH', 'RETH'];

let mockReadContract: ReturnType<typeof vi.fn>;

// The trove's BorrowerOperations-level (manager, receiver)
function stubReads(receiver: string) {
	mockReadContract.mockImplementation(
		(_config: unknown, { functionName }: { functionName: string }) => {
			switch (functionName) {
				case 'ownerOf':
					return Promise.resolve(OWNER);
				case 'removeManagerReceiverOf':
					return Promise.resolve([receiver, receiver]);
				default:
					return Promise.resolve(0n);
			}
		}
	);
}

describe('zapper receiver checks', () => {
	beforeEach(() => {
		vi.resetModules();
		mockReadContract = vi.fn();

		vi.doMock('@wagmi/core', () => ({
			readContract: mockReadContract,
			writeContract: vi.fn(),
			simulateContract: vi.fn(),
			getBlockNumber: vi.fn(),
			getBlock: vi.fn().mockResolvedValue({
				number: 0n,
				hash: '0x0000000000000000000000000000000000000000000000000000000000000001'
			}),
			getClient: vi.fn()
		}));

		vi.doMock('#lib/internals/web3/index.js', () => ({
			CHAIN_CONFIG: { id: 1, name: 'Ethereum' },
			wagmiConfig: {},
			getBranch: (branchId: number) => ({ symbol: SYMBOLS[branchId] }),
			getBranchContract: (branchId: number, name: string) => ({
				address: `0x${name}${branchId}`,
				abi: []
			}),
			getProtocolContract: (name: string) => ({ address: `0x${name}`, abi: [] })
		}));
	});

	afterEach(() => {
		vi.resetModules();
	});

	// What the loan page decides its Leverage tab with
	describe('isLeverageZapperReceiver', () => {
		it("compares the receiver with the branch's leverage zapper", async () => {
			const { isLeverageZapperReceiver } = await import('#lib/internals/troves/zapper.js');

			stubReads('0xLeverageWETHZapper0');
			await expect(isLeverageZapperReceiver(0, 1n)).resolves.toBe(true);
			stubReads('0xLeverageLSTZapper2');
			await expect(isLeverageZapperReceiver(2, 1n)).resolves.toBe(true);
			// The LST zapper is no receiver on the ETH branch, nor is the zero address
			await aBlockLater();
			stubReads('0xLeverageLSTZapper0');
			await expect(isLeverageZapperReceiver(0, 1n)).resolves.toBe(false);
			stubReads(ZERO);
			await expect(isLeverageZapperReceiver(1, 1n)).resolves.toBe(false);
		});
	});

	describe('isZapperTroveReceiver', () => {
		it("reads the trove's receiver from the branch's BorrowerOperations", async () => {
			stubReads('0xLeverageWETHZapper0');
			const { isZapperTroveReceiver } = await import('#lib/internals/troves/troveData.js');

			await expect(isZapperTroveReceiver(0, 12345n, '0xLeverageWETHZapper0')).resolves.toBe(true);
			expect(mockReadContract).toHaveBeenCalledWith(
				{},
				expect.objectContaining({
					address: '0xBorrowerOperations0',
					functionName: 'removeManagerReceiverOf',
					args: [12345n]
				})
			);
		});

		it('compares addresses case-insensitively', async () => {
			stubReads('0xABCDEF0000000000000000000000000000000001');
			const { isZapperTroveReceiver } = await import('#lib/internals/troves/troveData.js');

			await expect(
				isZapperTroveReceiver(0, 1n, '0xabcdef0000000000000000000000000000000001')
			).resolves.toBe(true);
		});

		it('is false for a trove with no receiver', async () => {
			stubReads(ZERO);
			const { isZapperTroveReceiver } = await import('#lib/internals/troves/troveData.js');

			await expect(isZapperTroveReceiver(0, 1n, '0xLeverageWETHZapper0')).resolves.toBe(false);
		});
	});

	describe('leverage changes', () => {
		const base = { account: OWNER, troveId: TROVE_ID };

		const cases = [
			{
				name: 'lever up',
				refusal:
					"this loan wasn't opened through the app's zapper, so leverage changes aren't available for it. Use Update Loan to change it directly",
				run: async (branchId: 0 | 1 | 2) => {
					const { getUpdateLeverageSteps } = await import('#lib/internals/recipes/leverage.js');
					return getUpdateLeverageSteps({
						...base,
						branchId,
						recipeId: 'updateLeverage',
						direction: 'up',
						flashLoanAmount: 10n ** 18n,
						boldAmount: 10n ** 18n,
						maxUpfrontFee: 0n
					});
				}
			},
			// A close is no leverage change, and Update Loan can't close a loan:
			// the refusal spoke of both
			{
				name: 'close from collateral',
				refusal:
					"this loan wasn't opened through the app's zapper, so it can't be closed from its collateral. Repay with BOLD from your wallet instead",
				run: async (branchId: 0 | 1 | 2) => {
					const { getCloseLeverageSteps } = await import('#lib/internals/recipes/leverage.js');
					return getCloseLeverageSteps({
						...base,
						branchId,
						recipeId: 'closeLeverage',
						flashLoanAmount: 10n ** 18n,
						minCollateralAmount: 0n
					});
				}
			}
		];

		for (const { name, refusal, run } of cases) {
			it(`${name} is refused, in its own words, for a trove the zapper is not the receiver of`, async () => {
				stubReads(ZERO);
				const { describeFlowStartError } = await import('#lib/internals/recipes/startError.js');

				const failure = await run(1).then(
					() => null,
					(error: unknown) => error
				);
				expect(failure).toEqual(new Error(refusal));
				// Shown as the sentence it is, not wrapped in "Could not prepare"
				expect(describeFlowStartError(failure)).toBe(
					`${refusal[0]!.toUpperCase()}${refusal.slice(1)}.`
				);
			});

			it(`${name} builds its steps when the branch zapper is the receiver`, async () => {
				stubReads('0xLeverageLSTZapper1');

				const steps = await run(1);
				expect(steps.length).toBeGreaterThan(0);
			});
		}
	});
});

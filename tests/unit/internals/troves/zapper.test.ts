import { describe, it, expect, beforeEach, vi, afterEach, type Mock } from 'vitest';
import { aBlockLater } from '#lib/web3state/testing.svelte.js';
import { succeeded } from '../../../mocks/wagmiAnswers.js';

const OWNER = '0x1111111111111111111111111111111111111111' as const;
const ZERO = '0x0000000000000000000000000000000000000000' as const;
const OTHER = '0x2222222222222222222222222222222222222222' as const;
const ZAPPER = '0xLeverageWETHZapper0' as const;
const TROVE_ID = '12345';
const SYMBOLS = ['ETH', 'WSTETH', 'RETH'];

interface Call {
	functionName: string;
}

let mockReadContract: Mock<(config: unknown, call: Call) => Promise<unknown>>;

// The managers and the receiver a trove names on BorrowerOperations
function stubManagers({ add = ZERO, remove = ZERO, receiver = ZERO }: Record<string, string>) {
	mockReadContract.mockImplementation(async (_config: unknown, { functionName }: Call) => {
		switch (functionName) {
			case 'ownerOf':
				return OWNER;
			case 'addManagerOf':
				return add;
			case 'removeManagerReceiverOf':
				return [remove, receiver];
			default:
				return 0n;
		}
	});
}

// A trove whose zapper, or whoever `receiver` is, named itself as all three
const stubReads = (receiver: string) => stubManagers({ add: receiver, remove: receiver, receiver });

describe('zapper receiver checks', () => {
	beforeEach(() => {
		vi.resetModules();
		mockReadContract = vi.fn();

		vi.doMock('@wagmi/core', () => ({
			writeContract: vi.fn()
		}));
		vi.doMock('viem/actions', async (importOriginal) => ({
			...(await importOriginal<typeof import('viem/actions')>()),
			readContract: mockReadContract,
			multicall: async (config: unknown, { contracts }: { contracts: Call[] }) =>
				succeeded(await Promise.all(contracts.map((call) => mockReadContract(config, call)))),
			simulateContract: vi.fn(),
			getBlockNumber: vi.fn(),
			getBlock: vi.fn().mockResolvedValue({
				number: 0n,
				hash: '0x0000000000000000000000000000000000000000000000000000000000000001'
			})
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
				expect.anything(),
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

		// BorrowerOperations pays out to its remove manager's call alone, so a
		// zapper that is only the receiver is refused (NotOwnerNorRemoveManager)
		it.each([
			[OTHER, ZAPPER],
			[ZAPPER, OTHER]
		])('is false with %s as remove manager and %s as receiver', async (remove, receiver) => {
			stubManagers({ remove, receiver });
			const { isZapperTroveReceiver } = await import('#lib/internals/troves/troveData.js');

			await expect(isZapperTroveReceiver(0, 1n, ZAPPER)).resolves.toBe(false);
		});
	});

	// AddRemoveManagers._requireSenderIsOwnerOrAddManager, asked of mainnet for
	// each pair (a zapper's deposit simulated by the owner, 2026-12-21)
	describe('mayZapperPayIn', () => {
		it.each([
			['nobody', 'nobody', true],
			['nobody', 'the zapper', true],
			['nobody', 'another', true],
			['the zapper', 'nobody', true],
			['the zapper', 'the zapper', true],
			['the zapper', 'another', true],
			['another', 'nobody', false],
			['another', 'the zapper', true],
			['another', 'another', false]
		] as const)('with %s to add and %s to remove: %s', async (add, remove, may) => {
			const named = { nobody: ZERO, 'the zapper': ZAPPER.toUpperCase(), another: OTHER };
			// Whoever is paid what comes out has no say in what goes in
			const receiver = remove === 'the zapper' ? OTHER : ZAPPER;
			stubManagers({ add: named[add], remove: named[remove], receiver });
			const { mayZapperPayIn } = await import('#lib/internals/troves/troveData.js');

			await expect(mayZapperPayIn(0, 12345n, ZAPPER)).resolves.toBe(may);
			expect(mockReadContract).toHaveBeenCalledWith(
				expect.anything(),
				expect.objectContaining({
					address: '0xBorrowerOperations0',
					functionName: 'addManagerOf',
					args: [12345n]
				})
			);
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
						boldAmount: 2000n * 10n ** 18n,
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

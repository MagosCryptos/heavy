import { describe, it, expect, beforeEach, vi, afterEach } from 'vitest';
import type { WriteContract } from '#lib/web3state/index.js';
import type { RedeemBoldRequest } from '#lib/internals/recipes/types.js';
import type { Address } from '#lib/types/index.js';
import { contractAddress, standInWriteContract, placeholderContracts } from '../mocks/realAbis.js';

const MOCK_ACCOUNT = '0x1234567890123456789012345678901234567890' as Address;
const MOCK_TX_HASH =
	'0xabcdef1234567890abcdef1234567890abcdef1234567890abcdef1234567890' as `0x${string}`;

const ONE = 10n ** 18n;
const SLIPPAGE = 10n ** 15n; // 0.1%
const FEE_PCT = 5n * 10n ** 15n; // 0.5%

let mockReadContract: ReturnType<typeof vi.fn>;
let mockWriteContract: ReturnType<typeof vi.fn>;
// What a step's `send` is handed here in place of the one its transaction would
// hand it: the call, checked against its ABI, goes to the test's mock
let writeContract: WriteContract;
let mockSimulateContract: ReturnType<typeof vi.fn>;

describe('Redeem BOLD Flow Integration', () => {
	beforeEach(async () => {
		vi.clearAllMocks();
		vi.resetModules();

		mockReadContract = vi.fn();
		mockWriteContract = vi.fn().mockResolvedValue(MOCK_TX_HASH);
		writeContract = standInWriteContract(mockWriteContract);
		mockSimulateContract = vi.fn();

		vi.doMock('viem/actions', async (importOriginal) => ({
			...(await importOriginal<typeof import('viem/actions')>()),
			waitForTransactionReceipt: vi.fn().mockResolvedValue({ status: 'success' })
		}));
		vi.doMock('@wagmi/core', () => ({
			getBlockNumber: async () => 1n,
			getBlock: async () => ({
				number: 1n,
				hash: '0x0000000000000000000000000000000000000000000000000000000000000001'
			}),
			getClient: () => undefined,
			readContract: mockReadContract,
			simulateContract: mockSimulateContract
		}));

		vi.doMock('#lib/internals/web3/index.js', () => ({
			CHAIN_CONFIG: { id: 1, name: 'Ethereum' },
			wagmiConfig: { chains: [], getClient: () => ({}) },
			...placeholderContracts()
		}));
	});

	afterEach(() => {
		vi.resetModules();
	});

	function baseRequest(overrides: Partial<RedeemBoldRequest> = {}): RedeemBoldRequest {
		return {
			recipeId: 'redeemBold',
			account: MOCK_ACCOUNT,
			amount: 1000n * ONE,
			maxIterationsPerCollateral: 25,
			feePct: FEE_PCT,
			collRedeemed: [ONE, 2n * ONE, 0n],
			slippageTolerance: SLIPPAGE,
			...overrides
		};
	}

	describe('approval', () => {
		it('approves BOLD to the RedemptionHelper when allowance is insufficient', async () => {
			mockReadContract.mockResolvedValueOnce(0n); // allowance

			const { getRedeemBoldSteps } = await import('#lib/internals/recipes/redeem.js');
			const steps = await getRedeemBoldSteps(baseRequest());

			expect(steps.map((s) => s.id)).toEqual(['approve', 'redeem']);

			await steps[0]!.send(writeContract);
			const approveCall = mockWriteContract.mock.calls[0]![0];
			expect(approveCall.functionName).toBe('approve');
			// spender is the RedemptionHelper, not the CollateralRegistry
			expect(approveCall.args[0]).toBe(contractAddress('RedemptionHelper'));
			expect(approveCall.args[1]).toBe(1000n * ONE);
		});

		// The fee and the floors are the preview's; the approval isn't tied to any
		it('binds the redemption to its preview, and not the approval before it', async () => {
			mockReadContract.mockResolvedValueOnce(0n); // allowance

			const { getRedeemBoldSteps } = await import('#lib/internals/recipes/redeem.js');
			const steps = await getRedeemBoldSteps(baseRequest());

			expect(steps.map((s) => [s.id, s.drops?.includes('quotes') === true])).toEqual([
				['approve', false],
				['redeem', true]
			]);
		});

		it('skips approval when allowance is sufficient', async () => {
			mockReadContract.mockResolvedValueOnce(2000n * ONE); // allowance

			const { getRedeemBoldSteps } = await import('#lib/internals/recipes/redeem.js');
			const steps = await getRedeemBoldSteps(baseRequest());

			expect(steps.map((s) => s.id)).toEqual(['redeem']);
		});
	});

	describe('redeem execution', () => {
		async function executeRedeem(overrides: Partial<RedeemBoldRequest> = {}) {
			mockReadContract.mockResolvedValueOnce(2000n * ONE); // allowance sufficient
			const { getRedeemBoldSteps } = await import('#lib/internals/recipes/redeem.js');
			const steps = await getRedeemBoldSteps(baseRequest(overrides));
			const redeemStep = steps.find((s) => s.id === 'redeem')!;
			const hash = await redeemStep.send(writeContract);
			expect(hash).toBe(MOCK_TX_HASH);
			return mockWriteContract.mock.calls.at(-1)![0];
		}

		it('calls RedemptionHelper.redeemCollateral with slippage-protected args', async () => {
			const call = await executeRedeem();

			expect(call.address).toBe(contractAddress('RedemptionHelper'));
			expect(call.functionName).toBe('redeemCollateral');

			const [amount, maxIterations, maxFeePct, minCollRedeemed] = call.args;
			expect(amount).toBe(1000n * ONE);
			expect(maxIterations).toBe(25n);
			// max fee = predicted fee + slippage tolerance, not 100%
			expect(maxFeePct).toBe(FEE_PCT + SLIPPAGE);
			// per-branch floors = predicted collateral * (1 - slippage)
			expect(minCollRedeemed).toEqual([
				(ONE * (ONE - SLIPPAGE)) / ONE,
				(2n * ONE * (ONE - SLIPPAGE)) / ONE,
				0n
			]);
		});

		it('passes 0 iterations through verbatim (on-chain: unlimited)', async () => {
			const call = await executeRedeem({ maxIterationsPerCollateral: 0 });
			expect(call.args[1]).toBe(0n);
		});

		it('honors an explicit iteration limit', async () => {
			const call = await executeRedeem({ maxIterationsPerCollateral: 7 });
			expect(call.args[1]).toBe(7n);
		});

		it('refuses to build steps without collateral floors, before any transaction', async () => {
			const { getRedeemBoldSteps } = await import('#lib/internals/recipes/redeem.js');

			// The guard must fire before the approval step can execute (and
			// even before the allowance read), so no gas is spent on an
			// approval for a redemption that cannot be protected
			await expect(getRedeemBoldSteps(baseRequest({ collRedeemed: [] }))).rejects.toThrow(
				/preview unavailable/i
			);
			expect(mockReadContract).not.toHaveBeenCalled();
			expect(mockWriteContract).not.toHaveBeenCalled();
		});
	});

	describe('getTruncatedAmount', () => {
		// The submitted amount must be capped at the simulation's
		// truncatedBold: on-chain the fee rate is computed from the ATTEMPTED
		// amount, so an uncapped request overpays the fee or reverts on the
		// max-fee check
		it('caps to truncatedBold when the shortfall exceeds the dust threshold', async () => {
			const { getTruncatedAmount } = await import('#lib/internals/protocol/rules.js');
			expect(getTruncatedAmount(1000n * ONE, 900n * ONE)).toBe(900n * ONE);
		});

		it('caps to zero when nothing is redeemable', async () => {
			const { getTruncatedAmount } = await import('#lib/internals/protocol/rules.js');
			expect(getTruncatedAmount(1000n * ONE, 0n)).toBe(0n);
		});

		it('ignores wei-level rounding shortfall from the proportional split', async () => {
			const { getTruncatedAmount, REDEMPTION_TRUNCATION_DUST } =
				await import('#lib/internals/protocol/rules.js');
			expect(getTruncatedAmount(1000n * ONE, 1000n * ONE - REDEMPTION_TRUNCATION_DUST)).toBeNull();
		});

		it('returns null when nothing was truncated', async () => {
			const { getTruncatedAmount } = await import('#lib/internals/protocol/rules.js');
			expect(getTruncatedAmount(1000n * ONE, 1000n * ONE)).toBeNull();
		});
	});

	describe('simulateRedemption', () => {
		it('maps the truncateRedemption simulation result', async () => {
			mockSimulateContract.mockResolvedValueOnce({
				result: [
					900n * ONE, // truncatedBold
					FEE_PCT,
					[
						{ bold: 500n * ONE, coll: ONE },
						{ bold: 400n * ONE, coll: 2n * ONE },
						{ bold: 0n, coll: 0n }
					]
				]
			});

			const { simulateRedemption } = await import('#lib/internals/redemption/truncate.js');
			const simulation = await simulateRedemption(1000n * ONE, 25);

			expect(simulation).toEqual({
				truncatedBold: 900n * ONE,
				feePct: FEE_PCT,
				collRedeemed: [ONE, 2n * ONE, 0n]
			});

			const call = mockSimulateContract.mock.calls[0]![1];
			expect(call.address).toBe(contractAddress('RedemptionHelper'));
			expect(call.functionName).toBe('truncateRedemption');
			expect(call.args).toEqual([1000n * ONE, 25n]);
			// zero address lets the simulation run without a connected wallet
			expect(call.account).toBe('0x0000000000000000000000000000000000000000');
		});

		it('propagates simulation failures', async () => {
			mockSimulateContract.mockRejectedValueOnce(new Error('rpc down'));

			const { simulateRedemption } = await import('#lib/internals/redemption/truncate.js');
			await expect(simulateRedemption(1000n * ONE, 25)).rejects.toThrow('rpc down');
		});
	});
});

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import type { WriteContract } from '#lib/web3state/index.js';
import { maxUint256 } from 'viem';
import type { Address } from '#lib/types/index.js';
import { standInWriteContract } from '../../../mocks/realAbis.js';

/**
 * The sBOLD vault flows: deposit (approve BOLD to the vault if needed, then
 * ERC-4626 deposit) and redeem (one ERC-4626 redeem, no approval).
 */

const ACCOUNT = '0x1234567890123456789012345678901234567890' as Address;
const SBOLD = '0x50bd66d59911f5e086ec87ae43c811e0d059dd11' as Address;
const TX_HASH = `0x${'ab'.repeat(32)}` as const;
const AMOUNT = 1234n * 10n ** 18n;
// What the form previewed for AMOUNT: sBOLD shares at 1.1 BOLD each
const SHARES = 1121n * 10n ** 18n;

let mockReadContract: ReturnType<typeof vi.fn>;

/** The vault answers its allowance and previews as given, and takes any deposit unless told what it takes */
function vaultAnswers(given: {
	allowance?: bigint;
	previewDeposit?: bigint;
	previewRedeem?: bigint;
	maxDeposit?: bigint;
}) {
	const answers = { maxDeposit: maxUint256, ...given };
	mockReadContract.mockImplementation(async (_config, { functionName }) => {
		const answer = answers[functionName as keyof typeof answers];
		if (answer === undefined) throw new Error(`unexpected read: ${functionName}`);
		return answer;
	});
}
let mockWrite: ReturnType<typeof vi.fn>;
// What a step's `send` is handed here in place of the one its transaction would
// hand it: the call, checked against its ABI, goes to the test's mock
let writeContract: WriteContract;

function mockModules(sboldAddress: string) {
	vi.doMock('$app/env/public', async (importOriginal) => ({
		...(await importOriginal<Record<string, string>>()),
		PUBLIC_CONTRACT_SBOLD: sboldAddress
	}));
	vi.doMock('@wagmi/core', async (importOriginal) => ({
		...(await importOriginal<typeof import('@wagmi/core')>())
	}));
	vi.doMock('viem/actions', async (importOriginal) => ({
		...(await importOriginal<typeof import('viem/actions')>()),
		readContract: mockReadContract,
		getBlockNumber: vi.fn().mockResolvedValue(0n),
		getBlock: vi.fn().mockResolvedValue({
			number: 0n,
			hash: '0x0000000000000000000000000000000000000000000000000000000000000001'
		})
	}));
}

function written(call: number) {
	return mockWrite.mock.calls[call]![0];
}

describe('sBOLD flows', () => {
	beforeEach(async () => {
		vi.resetModules();
		mockReadContract = vi.fn();
		mockWrite = vi.fn().mockResolvedValue(TX_HASH);
		writeContract = standInWriteContract(mockWrite);
		mockModules(SBOLD);
	});

	afterEach(() => {
		vi.doUnmock('$app/env/public');
		vi.doUnmock('@wagmi/core');
		vi.resetModules();
	});

	describe('getSboldDepositSteps', () => {
		const request = {
			recipeId: 'sboldDeposit',
			account: ACCOUNT,
			boldAmount: AMOUNT,
			expectedSbold: SHARES
		} as const;

		it("reads the account's BOLD allowance to the vault", async () => {
			vaultAnswers({ allowance: AMOUNT - 1n });
			const { getSboldDepositSteps } = await import('#lib/internals/recipes/sbold.js');
			const { getProtocolContract } = await import('#lib/internals/web3/index.js');

			await getSboldDepositSteps(request);

			expect(mockReadContract.mock.calls.map(([, call]) => call)).toContainEqual(
				expect.objectContaining({
					address: getProtocolContract('BoldToken').address,
					functionName: 'allowance',
					args: [ACCOUNT, SBOLD]
				})
			);
		});

		// The approval came first, and was paid for before the deposit was refused
		it('asks for nothing, the approval included, while the vault takes no deposits', async () => {
			vaultAnswers({ allowance: 0n, maxDeposit: 0n });
			const { getSboldDepositSteps } = await import('#lib/internals/recipes/sbold.js');
			const { describeFlowStartError } = await import('#lib/internals/recipes/startError.js');

			const refused = await getSboldDepositSteps(request).catch((error: unknown) => error);

			expect(describeFlowStartError(refused)).toBe(
				"The sBOLD vault takes no deposits right now. It takes none while it is paused, holds more collateral from liquidations than its limit, or can't price that collateral."
			);
			expect(mockReadContract.mock.calls.map(([, call]) => call)).toContainEqual(
				expect.objectContaining({ address: SBOLD, functionName: 'maxDeposit', args: [ACCOUNT] })
			);
		});

		it('only deposits when the allowance covers the amount', async () => {
			vaultAnswers({ allowance: AMOUNT, previewDeposit: SHARES });
			const { getSboldDepositSteps } = await import('#lib/internals/recipes/sbold.js');

			const steps = await getSboldDepositSteps(request);

			expect(steps.map((s) => s.id)).toEqual(['deposit']);
		});

		it('asks for no approval, and reads no allowance, when sBOLD is off', async () => {
			vi.resetModules();
			mockModules('');
			const { getSboldDepositSteps } = await import('#lib/internals/recipes/sbold.js');

			const steps = await getSboldDepositSteps(request);

			expect(steps.map((s) => s.id)).toEqual(['deposit']);
			expect(mockReadContract).not.toHaveBeenCalled();
		});

		it('approves exactly the deposit amount to the vault, then deposits it', async () => {
			vaultAnswers({ allowance: 0n, previewDeposit: SHARES });
			const { getSboldDepositSteps } = await import('#lib/internals/recipes/sbold.js');
			const { getProtocolContract } = await import('#lib/internals/web3/index.js');

			const steps = await getSboldDepositSteps(request);
			expect(steps.map((s) => s.id)).toEqual(['approve', 'deposit']);

			await steps[0]!.send(writeContract);
			expect(written(0)).toMatchObject({
				address: getProtocolContract('BoldToken').address,
				functionName: 'approve',
				args: [SBOLD, AMOUNT],
				account: ACCOUNT
			});

			await steps[1]!.send(writeContract);
			expect(written(1)).toMatchObject({
				address: SBOLD,
				functionName: 'deposit',
				args: [AMOUNT, ACCOUNT],
				account: ACCOUNT
			});
		});

		it('skips the approval when the allowance already covers the deposit', async () => {
			vaultAnswers({ allowance: AMOUNT });
			const { getSboldDepositSteps } = await import('#lib/internals/recipes/sbold.js');

			const steps = await getSboldDepositSteps(request);
			expect(steps.map((s) => s.id)).toEqual(['deposit']);
		});
	});

	// The vault takes no minimum out, so the step checks what it would give now
	// against what the form showed
	describe('a deposit whose share price moved', () => {
		const request = {
			recipeId: 'sboldDeposit',
			account: ACCOUNT,
			boldAmount: AMOUNT,
			expectedSbold: SHARES
		} as const;
		const floor = (SHARES * 9950n) / 10000n; // 0.5% under what was shown

		async function deposit(previewDeposit: bigint) {
			vaultAnswers({ allowance: AMOUNT, previewDeposit });
			const { getSboldDepositSteps } = await import('#lib/internals/recipes/sbold.js');
			const [step] = await getSboldDepositSteps(request);
			return step!.send(writeContract);
		}

		it('sends it at exactly 0.5% under what was shown', async () => {
			await expect(deposit(floor)).resolves.toBe(TX_HASH);
		});

		it('refuses one wei below that, before it asks for anything to be written', async () => {
			const { Web3TermsMovedError } = await import('#lib/web3state/index.js');

			await expect(deposit(floor - 1n)).rejects.toBeInstanceOf(Web3TermsMovedError);
			await expect(deposit(floor - 1n)).rejects.toThrow('would now mint');
			expect(mockWrite).not.toHaveBeenCalled();
			expect(mockWrite).not.toHaveBeenCalled();
		});

		it('sends it when the vault gives more than was shown', async () => {
			await expect(deposit(SHARES * 2n)).resolves.toBe(TX_HASH);
		});
	});

	describe('a redemption whose share price moved', () => {
		const BOLD_OUT = 1358n * 10n ** 18n;
		const request = {
			recipeId: 'sboldRedeem',
			account: ACCOUNT,
			sboldAmount: AMOUNT,
			expectedBold: BOLD_OUT
		} as const;
		const floor = (BOLD_OUT * 9950n) / 10000n;

		async function redeem(previewRedeem: bigint) {
			vaultAnswers({ previewRedeem });
			const { getSboldRedeemSteps } = await import('#lib/internals/recipes/sbold.js');
			const [step] = await getSboldRedeemSteps(request);
			return step!.send(writeContract);
		}

		it('sends it at exactly 0.5% under what was shown', async () => {
			await expect(redeem(floor)).resolves.toBe(TX_HASH);
		});

		it('refuses one wei below that, before it asks for anything to be written', async () => {
			const { Web3TermsMovedError } = await import('#lib/web3state/index.js');

			await expect(redeem(floor - 1n)).rejects.toBeInstanceOf(Web3TermsMovedError);
			await expect(redeem(floor - 1n)).rejects.toThrow('would now pay');
			expect(mockWrite).not.toHaveBeenCalled();
			expect(mockWrite).not.toHaveBeenCalled();
		});
	});

	describe('getSboldRedeemSteps', () => {
		it('redeems the shares to the account in one step', async () => {
			vaultAnswers({ previewRedeem: AMOUNT });
			const { getSboldRedeemSteps } = await import('#lib/internals/recipes/sbold.js');

			const steps = await getSboldRedeemSteps({
				recipeId: 'sboldRedeem',
				account: ACCOUNT,
				sboldAmount: AMOUNT,
				expectedBold: AMOUNT
			});
			expect(steps.map((s) => s.id)).toEqual(['redeem']);

			await steps[0]!.send(writeContract);
			expect(written(0)).toMatchObject({
				address: SBOLD,
				functionName: 'redeem',
				args: [AMOUNT, ACCOUNT, ACCOUNT],
				account: ACCOUNT
			});
		});
	});
});

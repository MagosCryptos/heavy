import { describe, it, expect, vi, beforeEach } from 'vitest';
import { writeContract } from '@wagmi/core';
import type {
	EarnWithdrawRequest,
	EarnClaimRequest,
	EarnClaimCollRequest,
	EarnCompoundRequest
} from '#lib/transactions/types.js';
import type { BranchId } from '#lib/types/index.js';

vi.mock('@wagmi/core', async () => {
	const { encodingWrite } = await import('../mocks/realAbis.js');
	return {
		writeContract: vi.fn(encodingWrite(async () => '0xmockhash' as `0x${string}`)),
		// sendChecked simulates every write first; these pass it through
		simulateContract: vi.fn().mockResolvedValue({ result: undefined, request: {} }),
		getBlockNumber: vi.fn().mockResolvedValue(0n)
	};
});

vi.mock('#lib/internals/web3/index.js', async () => {
	const { placeholderContracts } = await import('../mocks/realAbis.js');
	return {
		CHAIN_CONFIG: { id: 1, name: 'Ethereum' },
		wagmiConfig: {},
		getBranchContract: placeholderContracts().getBranchContract
	};
});

const ACCOUNT = '0x1234567890123456789012345678901234567890' as const;

describe('Earn withdraw / claim / recovery flows', () => {
	beforeEach(() => {
		vi.mocked(writeContract).mockClear();
	});

	describe('resolveClaimRewards', () => {
		it('honors the checkbox for a partial withdraw', async () => {
			const { resolveClaimRewards } = await import('#lib/transactions/flows/earnWithdraw.js');
			expect(resolveClaimRewards(50n, 100n, true)).toBe(true);
			expect(resolveClaimRewards(50n, 100n, false)).toBe(false);
		});

		it('forces the claim on a full withdraw regardless of the checkbox', async () => {
			const { resolveClaimRewards } = await import('#lib/transactions/flows/earnWithdraw.js');
			expect(resolveClaimRewards(100n, 100n, false)).toBe(true);
			expect(resolveClaimRewards(100n, 100n, true)).toBe(true);
		});

		it('treats a zero withdraw as not-full (checkbox wins)', async () => {
			const { resolveClaimRewards } = await import('#lib/transactions/flows/earnWithdraw.js');
			expect(resolveClaimRewards(0n, 0n, false)).toBe(false);
			expect(resolveClaimRewards(0n, 100n, true)).toBe(true);
		});
	});

	describe('withdraw', () => {
		it('passes claimRewards=true through to withdrawFromSP', async () => {
			const { getEarnWithdrawSteps } = await import('#lib/transactions/flows/earnWithdraw.js');
			const request: EarnWithdrawRequest = {
				flowId: 'earnWithdraw',
				account: ACCOUNT,
				branchId: 1 as BranchId,
				amount: 500n,
				claimRewards: true
			};
			const steps = await getEarnWithdrawSteps(request);
			await steps[0]!.execute();

			expect(writeContract).toHaveBeenCalledWith(
				expect.anything(),
				expect.objectContaining({ functionName: 'withdrawFromSP', args: [500n, true] })
			);
		});

		it('passes claimRewards=false through to withdrawFromSP', async () => {
			const { getEarnWithdrawSteps } = await import('#lib/transactions/flows/earnWithdraw.js');
			const request: EarnWithdrawRequest = {
				flowId: 'earnWithdraw',
				account: ACCOUNT,
				branchId: 0 as BranchId,
				amount: 500n,
				claimRewards: false
			};
			const steps = await getEarnWithdrawSteps(request);
			await steps[0]!.execute();

			expect(writeContract).toHaveBeenCalledWith(
				expect.anything(),
				expect.objectContaining({ functionName: 'withdrawFromSP', args: [500n, false] })
			);
		});

		it('labels the step by whether rewards are claimed', async () => {
			const { getEarnWithdrawSteps } = await import('#lib/transactions/flows/earnWithdraw.js');
			const base = {
				flowId: 'earnWithdraw' as const,
				account: ACCOUNT,
				branchId: 0 as BranchId,
				amount: 1n
			};
			const claimSteps = await getEarnWithdrawSteps({ ...base, claimRewards: true });
			const noClaimSteps = await getEarnWithdrawSteps({ ...base, claimRewards: false });
			expect(claimSteps[0]!.label).toBe('Withdraw & Claim Rewards');
			expect(noClaimSteps[0]!.label).toBe('Withdraw from Stability Pool');
		});
	});

	describe('claim (active deposit)', () => {
		it('claims via withdrawFromSP(0, true)', async () => {
			const { getEarnClaimSteps } = await import('#lib/transactions/flows/earnWithdraw.js');
			const request: EarnClaimRequest = {
				flowId: 'earnClaim',
				account: ACCOUNT,
				branchId: 2 as BranchId
			};
			const steps = await getEarnClaimSteps(request);
			await steps[0]!.execute();

			expect(writeContract).toHaveBeenCalledWith(
				expect.anything(),
				expect.objectContaining({ functionName: 'withdrawFromSP', args: [0n, true] })
			);
		});
	});

	describe('claim collateral (no deposit left)', () => {
		it('recovers stashed collateral via claimAllCollGains()', async () => {
			const { getEarnClaimCollSteps } = await import('#lib/transactions/flows/earnWithdraw.js');
			const request: EarnClaimCollRequest = {
				flowId: 'earnClaimColl',
				account: ACCOUNT,
				branchId: 1 as BranchId
			};
			const steps = await getEarnClaimCollSteps(request);

			expect(steps).toHaveLength(1);
			expect(steps[0]!.id).toBe('claimColl');

			await steps[0]!.execute();
			expect(writeContract).toHaveBeenCalledWith(
				expect.anything(),
				expect.objectContaining({ functionName: 'claimAllCollGains', args: [] })
			);
		});
	});

	describe('compound (regression: must not claim collateral)', () => {
		it('compounds via withdrawFromSP(0, false)', async () => {
			const { getEarnCompoundSteps } = await import('#lib/transactions/flows/earnWithdraw.js');
			const request: EarnCompoundRequest = {
				flowId: 'earnCompound',
				account: ACCOUNT,
				branchId: 0 as BranchId
			};
			const steps = await getEarnCompoundSteps(request);
			await steps[0]!.execute();

			expect(writeContract).toHaveBeenCalledWith(
				expect.anything(),
				expect.objectContaining({ functionName: 'withdrawFromSP', args: [0n, false] })
			);
		});
	});
});

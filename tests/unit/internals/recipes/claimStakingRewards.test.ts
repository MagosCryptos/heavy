import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import type { Address } from '#lib/types/index.js';
import { encodingWrite } from '../../../mocks/realAbis.js';
import { tellSending, write } from '../../../mocks/sending.js';

/**
 * Claiming V1 staking rewards: one Governance.claimFromStakingV1 call, which
 * pays the account's pending gains and its proxy's balances to the account.
 */

const ACCOUNT = '0x1234567890123456789012345678901234567890' as Address;
const TX_HASH = `0x${'ab'.repeat(32)}` as const;

let mockSimulate: ReturnType<typeof vi.fn>;
let mockWrite: ReturnType<typeof vi.fn>;

describe('getClaimStakingRewardsSteps', () => {
	beforeEach(async () => {
		vi.resetModules();
		mockSimulate = vi.fn().mockResolvedValue({ result: undefined, request: {} });
		mockWrite = vi.fn().mockResolvedValue(TX_HASH);
		vi.doMock('@wagmi/core', async (importOriginal) => ({
			...(await importOriginal<typeof import('@wagmi/core')>()),
			simulateContract: mockSimulate,
			writeContract: encodingWrite(mockWrite),
			getBlockNumber: vi.fn().mockResolvedValue(0n),
			// The layer asks whether the sender is a plain account, and for an estimate
			getBytecode: vi.fn().mockResolvedValue(undefined),
			estimateGas: vi.fn().mockResolvedValue(200_000n)
		}));
		await tellSending();
	});

	afterEach(() => {
		vi.resetModules();
	});

	it('claims to the account from Governance, simulating first', async () => {
		const { getClaimStakingRewardsSteps } = await import('#lib/internals/recipes/stake.js');
		const { getProtocolContract } = await import('#lib/internals/web3/index.js');
		const governance = getProtocolContract('Governance');

		const steps = await getClaimStakingRewardsSteps({
			recipeId: 'claimStakingRewards',
			account: ACCOUNT
		});
		expect(steps.map((s) => s.id)).toEqual(['claim']);

		expect(await steps[0]!.send(write)).toBe(TX_HASH);
		const [, written] = mockWrite.mock.calls[0]!;
		expect(written).toMatchObject({
			address: governance.address,
			functionName: 'claimFromStakingV1',
			args: [ACCOUNT],
			account: ACCOUNT,
			chainId: 1
		});
		expect(mockSimulate).toHaveBeenCalledBefore(mockWrite);
		expect(mockSimulate.mock.calls[0]![1]).toMatchObject({
			functionName: 'claimFromStakingV1',
			args: [ACCOUNT]
		});
	});

	it('doesn’t send when the simulation reverts', async () => {
		mockSimulate.mockRejectedValue(new Error('execution reverted'));
		const { getClaimStakingRewardsSteps } = await import('#lib/internals/recipes/stake.js');

		const [step] = await getClaimStakingRewardsSteps({
			recipeId: 'claimStakingRewards',
			account: ACCOUNT
		});

		await expect(step!.send(write)).rejects.toThrow('execution reverted');
		expect(mockWrite).not.toHaveBeenCalled();
	});
});

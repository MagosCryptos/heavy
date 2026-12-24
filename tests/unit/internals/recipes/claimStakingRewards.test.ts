import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import type { WriteContract } from '#lib/web3state/index.js';
import type { Address } from '#lib/types/index.js';
import { standInWriteContract } from '../../../mocks/realAbis.js';

/**
 * Claiming V1 staking rewards: one Governance.claimFromStakingV1 call, which
 * pays the account's pending gains and its proxy's balances to the account.
 */

const ACCOUNT = '0x1234567890123456789012345678901234567890' as Address;
const TX_HASH = `0x${'ab'.repeat(32)}` as const;

let mockWrite: ReturnType<typeof vi.fn>;
// What a step's `send` is handed here in place of the one its transaction would
// hand it: the call, checked against its ABI, goes to the test's mock
let writeContract: WriteContract;

describe('getClaimStakingRewardsSteps', () => {
	beforeEach(() => {
		vi.resetModules();
		mockWrite = vi.fn().mockResolvedValue(TX_HASH);
		writeContract = standInWriteContract(mockWrite);
	});

	afterEach(() => {
		vi.resetModules();
	});

	// That the call is simulated before the wallet is asked, and not sent when
	// the simulation reverts, is the `writeContract` a transaction hands a step
	// (tests/unit/web3state/write.test.ts)
	it('claims to the account from Governance, in one step', async () => {
		const { getClaimStakingRewardsSteps } = await import('#lib/internals/recipes/stake.js');
		const { getProtocolContract } = await import('#lib/internals/web3/index.js');
		const governance = getProtocolContract('Governance');

		const steps = await getClaimStakingRewardsSteps({
			recipeId: 'claimStakingRewards',
			account: ACCOUNT
		});
		expect(steps.map((s) => s.id)).toEqual(['claim']);

		expect(await steps[0]!.send(writeContract)).toBe(TX_HASH);
		expect(mockWrite.mock.calls).toEqual([
			[
				expect.objectContaining({
					address: governance.address,
					functionName: 'claimFromStakingV1',
					args: [ACCOUNT],
					account: ACCOUNT
				})
			]
		]);
	});
});

// The LUSD and ETH a wallet's V1 staking has earned and not claimed, for the
// claim page. Create during component initialisation.

import { readStakingRewards } from '#lib/internals/governance/stakingRewards.js';
import { walletResource } from '#lib/models/account/walletResource.svelte.js';

/**
 * Staking rewards accrue in the V1 LQTYStaking contract, held by the user's
 * governance proxy: LUSD from V1 borrowing fees, ETH from V1 redemption fees.
 * Gains already moved into the proxy count too. Null until read, and when the
 * read failed; read again after a transaction that stakes, unstakes or claims.
 */
export function walletStakingRewards() {
	return walletResource('stakingRewards', 'load staking rewards', readStakingRewards, 'stake');
}

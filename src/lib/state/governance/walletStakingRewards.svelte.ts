// The LUSD and ETH a wallet's V1 staking has earned and not claimed, for the
// claim page. Create during component initialisation.

import {
	readStakingRewards,
	type StakingRewards
} from '#lib/internals/governance/stakingRewards.js';
import { wallet } from '#lib/state/index.js';
import { Web3Value } from '#lib/web3state/index.js';

/**
 * Staking rewards accrue in the V1 LQTYStaking contract, held by the user's
 * governance proxy: LUSD from V1 borrowing fees, ETH from V1 redemption fees.
 * Gains already moved into the proxy count too. Null until read, and when the
 * read failed; read again once a block, and after a transaction.
 */
export function valueOfWalletStakingRewards(): Web3Value<StakingRewards> {
	return new Web3Value({
		label: 'load staking rewards',
		read: readStakingRewards,
		of: () => (wallet.address ? [wallet.address] : null)
	});
}

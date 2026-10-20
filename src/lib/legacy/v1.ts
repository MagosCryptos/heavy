// What an account still has in Liquity V1: an LQTY stake, and the LQTY its
// Stability Pool deposit earned. Upstream only points these out, with a
// banner linking to the docs; neither can be moved from here.

import { readContract } from '@wagmi/core';
import { V1StabilityPool } from '#lib/internals/abi/index.js';
import { V1_STABILITY_POOL } from '../../config/legacy.js';
import { CHAIN_CONFIG, getProtocolContract, wagmiConfig } from '#lib/internals/web3/index.js';
import type { Address } from '#lib/types/index.js';

/** Below this much unclaimed LQTY, the V1 Stability Pool banner stays hidden, as upstream */
export const V1_SP_LQTY_GAIN_THRESHOLD = 1000n * 10n ** 18n;

/**
 * LQTY the account itself has staked in V1's LQTYStaking. V2 governance
 * stakes there too, but through each user's proxy, which this doesn't read.
 */
export async function readV1Stake(account: Address): Promise<bigint> {
	return readContract(wagmiConfig, {
		...getProtocolContract('LqtyStaking'),
		functionName: 'stakes',
		args: [account]
	});
}

/** LQTY the account's V1 Stability Pool deposit has earned and not claimed; 0 off mainnet */
export async function readV1StabilityPoolLqtyGain(account: Address): Promise<bigint> {
	if (CHAIN_CONFIG.id !== 1) return 0n;
	return readContract(wagmiConfig, {
		address: V1_STABILITY_POOL,
		abi: V1StabilityPool,
		functionName: 'getDepositorLQTYGain',
		args: [account]
	});
}

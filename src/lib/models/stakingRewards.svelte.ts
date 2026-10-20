// The LUSD and ETH a wallet's V1 staking has earned and not claimed, for the
// claim page. Create during component initialisation.

import { wallet } from '#lib/stores/index.js';
import {
	readStakingRewards,
	type StakingRewards
} from '#lib/internals/governance/stakingRewards.js';
import { onInvalidate } from '#lib/utils/reactive/invalidation.js';

export class WalletStakingRewards {
	/** Staking rewards accrue in the V1 LQTYStaking contract, held by the
	 * user's governance proxy: LUSD from V1 borrowing fees, ETH from V1
	 * redemption fees. Gains already moved into the proxy count too. null
	 * until read, or when the read failed. */
	rewards = $state<StakingRewards | null>(null);
	loading = $state(false);
	loadFailed = $state(false);

	constructor() {
		// A cancellation token discards an in-flight load if the account switches
		// or disconnects before it resolves, so a stale response can't show
		// another wallet's rewards.
		$effect(() => {
			this.rewards = null;
			this.loadFailed = false;
			if (!(wallet.isConnected && wallet.address)) {
				this.loading = false;
				return;
			}
			let cancelled = false;
			this.load(() => cancelled);
			return () => {
				cancelled = true;
			};
		});

		// A transaction that stakes, unstakes or claims changes what is left to claim
		$effect(() => onInvalidate('stake', () => this.load()));
	}

	async load(isCancelled: () => boolean = () => false) {
		const account = wallet.address;
		if (!account) {
			if (!isCancelled()) this.rewards = null;
			return;
		}

		this.loading = true;
		this.loadFailed = false;
		try {
			const next = await readStakingRewards(account);
			if (isCancelled()) return;
			this.rewards = next;
		} catch (error) {
			if (isCancelled()) return;
			console.error('Failed to load staking rewards:', error);
			this.rewards = null;
			this.loadFailed = true;
		} finally {
			if (!isCancelled()) this.loading = false;
		}
	}
}

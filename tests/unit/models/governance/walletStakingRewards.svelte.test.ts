import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { flushSync } from 'svelte';
import type { StakingRewards } from '#lib/internals/governance/stakingRewards.js';
import { invalidate } from '#lib/query/invalidation.js';

/**
 * The claim page's rewards are read for the wallet's account, and again after
 * a transaction that stakes or claims. A reload still running when the wallet
 * moves to another account is the first account's, and must not land.
 */

const FIRST = '0x1111111111111111111111111111111111111111';
const SECOND = '0x2222222222222222222222222222222222222222';

const wallet = vi.hoisted(() => ({ account: { address: undefined as string | undefined } }));
vi.mock('#lib/stores/index.js', () => ({
	wallet: {
		get address() {
			return wallet.account.address;
		}
	}
}));

const readStakingRewards = vi.hoisted(() => vi.fn());
vi.mock('#lib/internals/governance/stakingRewards.js', () => ({ readStakingRewards }));

const { walletStakingRewards } =
	await import('#lib/models/governance/walletStakingRewards.svelte.js');

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));
const rewards = (lusd: bigint): StakingRewards => ({ lusd, eth: 0n });

function deferred() {
	let resolve!: (value: StakingRewards) => void;
	const promise = new Promise<StakingRewards>((res) => (resolve = res));
	return { promise, resolve };
}

describe('walletStakingRewards', () => {
	let destroy: (() => void) | undefined;
	// A $state the wallet's address follows, so that changing it re-runs the read
	const connected = $state({ address: FIRST as string | undefined });

	beforeEach(() => {
		readStakingRewards.mockReset();
		connected.address = FIRST;
		Object.defineProperty(wallet.account, 'address', {
			get: () => connected.address,
			configurable: true
		});
	});

	afterEach(() => {
		destroy?.();
		destroy = undefined;
	});

	function create() {
		let value!: ReturnType<typeof walletStakingRewards>;
		destroy = $effect.root(() => {
			value = walletStakingRewards();
			$effect(() => void value.current);
		});
		flushSync();
		return value;
	}

	it('never shows the rewards of the account it left, from a reload that outlived the switch', async () => {
		const firstReload = deferred();
		const second = deferred();
		readStakingRewards
			.mockResolvedValueOnce(rewards(1n))
			.mockReturnValueOnce(firstReload.promise)
			.mockReturnValueOnce(second.promise);
		const value = create();
		await settle();
		expect(value.current).toEqual(rewards(1n));

		void invalidate(['stake']);
		flushSync();
		await settle();
		connected.address = SECOND;
		flushSync();
		await settle();
		second.resolve(rewards(2n));
		await settle();
		firstReload.resolve(rewards(9n));
		await settle();

		expect(readStakingRewards.mock.calls.map(([account]) => account)).toEqual([
			FIRST,
			FIRST,
			SECOND
		]);
		expect(value.current).toEqual(rewards(2n));
	});
});

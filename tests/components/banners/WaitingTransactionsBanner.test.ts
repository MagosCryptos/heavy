import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import type { createReactiveWallet } from '../../mocks/reactiveWallet.svelte.js';
import { BLOCK_TIME_MS } from '#lib/utils/timing.js';

/**
 * The account has transactions waiting to be mined, from this app or any
 * other: a reload mid-transaction, or one sent elsewhere, is found here
 */

const A = '0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa' as const;
const B = '0xbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb' as const;

let wallet: ReturnType<typeof createReactiveWallet>;
let waitingTransactions: {
	count: number;
	refresh: ReturnType<typeof vi.fn>;
};
let cleanup: (() => void) | null = null;

async function mountBanner() {
	const { mount, unmount, flushSync } = await import('svelte');
	const Banner = (
		await import('../../../src/lib/components/banners/WaitingTransactionsBanner.svelte')
	).default;
	const target = document.createElement('div');
	document.body.appendChild(target);
	const component = mount(Banner, { target });
	flushSync();
	cleanup = () => {
		unmount(component);
		target.remove();
		cleanup = null;
	};
	return { target, flushSync };
}

beforeEach(async () => {
	vi.resetModules();
	const { createReactiveWallet } = await import('../../mocks/reactiveWallet.svelte.js');
	const { createReactiveState } = await import('../../mocks/reactiveState.svelte.js');
	wallet = createReactiveWallet(A);
	waitingTransactions = createReactiveState({ count: 0, refresh: vi.fn() });
	vi.doMock('#lib/stores/index.js', () => ({ wallet, waitingTransactions }));
});

afterEach(() => {
	cleanup?.();
	vi.useRealTimers();
	vi.resetModules();
});

describe('WaitingTransactionsBanner', () => {
	// Showing the count is what reads it, for the account connected (the
	// store's own tests): the banner asks nothing while none are waiting
	it('asks the store for nothing with none waiting, on a connect or a switch', async () => {
		vi.useFakeTimers();
		const { flushSync } = await mountBanner();
		wallet.address = B;
		flushSync();
		await vi.advanceTimersByTimeAsync(2 * BLOCK_TIME_MS);

		expect(waitingTransactions.refresh).not.toHaveBeenCalled();
	});

	it('says one transaction is waiting, and what to do about it', async () => {
		waitingTransactions.count = 1;
		const { target } = await mountBanner();

		const message = target.querySelector('.message')?.textContent?.trim();
		expect(message).toContain('A transaction from this account is still waiting to be mined.');
		expect(message).toContain('speed it up or cancel it');
	});

	it('says how many are waiting', async () => {
		waitingTransactions.count = 3;
		const { target } = await mountBanner();

		expect(target.querySelector('.message')?.textContent).toContain(
			'3 transactions from this account are still waiting to be mined.'
		);
	});

	it('stays hidden with none waiting, or without a wallet', async () => {
		const { target, flushSync } = await mountBanner();
		expect(target.querySelector('.info-banner')).toBeNull();

		waitingTransactions.count = 1;
		wallet.address = undefined;
		flushSync();
		expect(target.querySelector('.info-banner')).toBeNull();
	});

	// A landing is seen within a block
	it('counts again once a block while some wait, and stops once they land', async () => {
		vi.useFakeTimers();
		const { target, flushSync } = await mountBanner();

		waitingTransactions.count = 1;
		flushSync();
		expect(target.querySelector('.info-banner')).not.toBeNull();
		await vi.advanceTimersByTimeAsync(BLOCK_TIME_MS - 1);
		expect(waitingTransactions.refresh).not.toHaveBeenCalled();
		await vi.advanceTimersByTimeAsync(1);
		expect(waitingTransactions.refresh).toHaveBeenCalledTimes(1);
		await vi.advanceTimersByTimeAsync(BLOCK_TIME_MS);
		expect(waitingTransactions.refresh).toHaveBeenCalledTimes(2);

		waitingTransactions.count = 0;
		flushSync();
		await vi.advanceTimersByTimeAsync(3 * BLOCK_TIME_MS);
		expect(waitingTransactions.refresh).toHaveBeenCalledTimes(2);
		expect(target.querySelector('.info-banner')).toBeNull();
	});
});

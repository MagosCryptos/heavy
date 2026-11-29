import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import type { createReactiveWallet } from '../../mocks/reactiveWallet.svelte.js';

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
	keepFresh: ReturnType<typeof vi.fn>;
};
let stopWatching: ReturnType<typeof vi.fn>;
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
	stopWatching = vi.fn();
	waitingTransactions = createReactiveState({
		count: 0,
		refresh: vi.fn(),
		keepFresh: vi.fn(() => stopWatching)
	});
	vi.doMock('#lib/stores/index.js', () => ({ wallet, waitingTransactions }));
});

afterEach(() => {
	cleanup?.();
	vi.resetModules();
});

describe('WaitingTransactionsBanner', () => {
	it('counts for the connected account, and again on a switch', async () => {
		const { flushSync } = await mountBanner();
		expect(waitingTransactions.refresh).toHaveBeenCalledWith(A);

		wallet.address = B;
		flushSync();
		expect(waitingTransactions.refresh).toHaveBeenLastCalledWith(B);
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

	it('counts again while some wait, and stops once they land', async () => {
		const { target, flushSync } = await mountBanner();
		expect(waitingTransactions.keepFresh).not.toHaveBeenCalled();

		waitingTransactions.count = 1;
		flushSync();
		expect(waitingTransactions.keepFresh).toHaveBeenCalledTimes(1);
		expect(target.querySelector('.info-banner')).not.toBeNull();

		waitingTransactions.count = 0;
		flushSync();
		expect(stopWatching).toHaveBeenCalledTimes(1);
		expect(target.querySelector('.info-banner')).toBeNull();
	});
});

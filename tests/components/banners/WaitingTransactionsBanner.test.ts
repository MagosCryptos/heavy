import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import type { createReactiveWallet } from '../../mocks/reactiveWallet.svelte.js';

/**
 * The account has transactions waiting to be mined, from this app or any
 * other: a reload mid-transaction, or one sent elsewhere, is found here.
 * When the count is read is the web3state layer's (waitingTable.svelte.test.ts)
 */

const A = '0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa' as const;

let wallet: ReturnType<typeof createReactiveWallet>;
let waitingTransactions: { count: number };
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
	waitingTransactions = createReactiveState({ count: 0 });
	vi.doMock('#lib/state/index.js', () => ({ wallet }));
	// The layer's count, as the app imports it: the rest of the layer is its own
	vi.doMock('#lib/web3state/index.js', async (importOriginal) => ({
		...(await importOriginal<typeof import('#lib/web3state/index.js')>()),
		waitingTransactions
	}));
});

afterEach(() => {
	cleanup?.();
	vi.useRealTimers();
	vi.resetModules();
});

describe('WaitingTransactionsBanner', () => {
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
});

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

/**
 * The on-demand wallet stack. AppKit and its adapter are most of the app's
 * JavaScript, so they load on Connect, or at startup only when the browser
 * remembers a connection.
 */

const STACK = { config: { mock: 'wallet config' }, appKit: { open: vi.fn() } };
const mockCreate = vi.fn();
vi.mock('#lib/internals/web3/wallet/appkit.js', () => ({ createWalletStack: () => mockCreate() }));

async function load() {
	return import('#lib/internals/web3/wallet/walletStack.js');
}

describe('loadWalletStack', () => {
	beforeEach(() => {
		vi.resetModules();
		mockCreate.mockReset().mockReturnValue(STACK);
	});

	it('creates the stack once, however often it is asked for', async () => {
		const { loadWalletStack, loadedWalletConfig } = await load();
		expect(loadedWalletConfig()).toBeNull();

		const [a, b] = await Promise.all([loadWalletStack(), loadWalletStack()]);
		await loadWalletStack();

		expect(a).toBe(STACK);
		expect(b).toBe(STACK);
		expect(mockCreate).toHaveBeenCalledTimes(1);
		expect(loadedWalletConfig()).toBe(STACK.config);
	});

	// A dropped chunk request must not leave Connect dead until a reload
	it('tries again after a failed load', async () => {
		mockCreate.mockImplementationOnce(() => {
			throw new Error('chunk failed');
		});
		const { loadWalletStack, loadedWalletConfig } = await load();

		await expect(loadWalletStack()).rejects.toThrow('chunk failed');
		expect(loadedWalletConfig()).toBeNull();

		await expect(loadWalletStack()).resolves.toBe(STACK);
		expect(mockCreate).toHaveBeenCalledTimes(2);
	});
});

describe('rememberedConnection', () => {
	afterEach(() => {
		localStorage.clear();
		vi.restoreAllMocks();
	});

	it('is null for a browser that never connected', async () => {
		const { rememberedConnection } = await load();
		expect(rememberedConnection()).toBeNull();
	});

	it('is connected while AppKit records a connection', async () => {
		const { rememberedConnection } = await load();

		localStorage.setItem('@appkit/connection_status', 'connected');
		expect(rememberedConnection()).toBe('connected');

		localStorage.clear();
		localStorage.setItem('@appkit/eip155:connected_connector_id', 'injected');
		expect(rememberedConnection()).toBe('connected');
	});

	it('is disconnected after a disconnect, whatever else is left behind', async () => {
		const { rememberedConnection } = await load();
		localStorage.setItem('@appkit/connection_status', 'disconnected');
		localStorage.setItem('@appkit/eip155:connected_connector_id', 'injected');

		expect(rememberedConnection()).toBe('disconnected');
	});

	it('is null when storage cannot be read', async () => {
		const { rememberedConnection } = await load();
		vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
			throw new DOMException('denied', 'SecurityError');
		});

		expect(rememberedConnection()).toBeNull();
	});
});

describe('hasAuthorizedInjectedWallet', () => {
	const cleanups: Array<() => void> = [];

	/** An EIP-6963 wallet answering eth_accounts with `accounts` (a promise that never settles for undefined) */
	function announce(accounts: string[] | undefined | Error) {
		const provider = {
			request: vi.fn(() =>
				accounts instanceof Error
					? Promise.reject(accounts)
					: accounts === undefined
						? new Promise(() => {})
						: Promise.resolve(accounts)
			)
		};
		const onRequest = () =>
			window.dispatchEvent(new CustomEvent('eip6963:announceProvider', { detail: { provider } }));
		window.addEventListener('eip6963:requestProvider', onRequest);
		cleanups.push(() => window.removeEventListener('eip6963:requestProvider', onRequest));
		return provider;
	}

	afterEach(() => {
		cleanups.splice(0).forEach((cleanup) => cleanup());
		delete (window as { ethereum?: unknown }).ethereum;
		vi.useRealTimers();
	});

	it('is true when an announced wallet already has an account for the site', async () => {
		const { hasAuthorizedInjectedWallet } = await load();
		announce([]);
		const wallet = announce(['0x1111111111111111111111111111111111111111']);

		await expect(hasAuthorizedInjectedWallet()).resolves.toBe(true);
		expect(wallet.request).toHaveBeenCalledWith({ method: 'eth_accounts' });
	});

	it('asks window.ethereum too, for wallets that do not announce themselves', async () => {
		const { hasAuthorizedInjectedWallet } = await load();
		(window as { ethereum?: unknown }).ethereum = {
			request: async () => ['0x1111111111111111111111111111111111111111']
		};

		await expect(hasAuthorizedInjectedWallet()).resolves.toBe(true);
	});

	it('is false with no wallet, no authorized account, or a wallet that fails', async () => {
		const { hasAuthorizedInjectedWallet } = await load();
		await expect(hasAuthorizedInjectedWallet()).resolves.toBe(false);

		announce([]);
		announce(new Error('locked'));
		await expect(hasAuthorizedInjectedWallet()).resolves.toBe(false);
	});

	it('stops waiting for a wallet that never answers', async () => {
		vi.useFakeTimers();
		const { hasAuthorizedInjectedWallet } = await load();
		announce(undefined);

		const answer = hasAuthorizedInjectedWallet();
		await vi.advanceTimersByTimeAsync(1000);

		await expect(answer).resolves.toBe(false);
	});
});

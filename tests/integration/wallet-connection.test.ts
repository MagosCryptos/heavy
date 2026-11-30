/**
 * Integration tests for wallet connection
 *
 * These tests verify that:
 * 1. The wallet store correctly responds to watchAccount callbacks
 * 2. State updates propagate correctly when wallets connect/disconnect
 * 3. The store follows AppKit's own wagmi config, which holds the connection,
 *    and loads it only on Connect or for a remembered connection
 *
 * Reads go through a separate plain config. A store that watched that one
 * would never see AppKit connect a wallet.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { settled } from '../mocks/settled.js';

// Use vi.hoisted to define mock state before mocks are hoisted
const { mockAccountState, accountCallbacks, resetMockState } = vi.hoisted(() => {
	const state = {
		current: {
			address: undefined as `0x${string}` | undefined,
			chainId: undefined as number | undefined,
			isConnected: false,
			isConnecting: false,
			isReconnecting: false
		}
	};

	const callbacks: Array<(account: typeof state.current) => void> = [];

	return {
		mockAccountState: state,
		accountCallbacks: callbacks,
		resetMockState: () => {
			state.current = {
				address: undefined,
				chainId: undefined,
				isConnected: false,
				isConnecting: false,
				isReconnecting: false
			};
			callbacks.length = 0;
		}
	};
});

// The on-demand wallet stack: AppKit's config, which holds the connection
const { stack, walletLoad } = vi.hoisted(() => ({
	stack: { config: { _testId: 'wallet-config' }, appKit: { open: vi.fn() } },
	walletLoad: {
		remembered: 'connected' as 'connected' | 'disconnected' | null,
		injected: false,
		fail: false,
		calls: 0
	}
}));

// Mock the web3 module
vi.mock('#lib/internals/web3/index.js', () => ({
	wagmiConfig: { _testId: 'read-config' }, // Identifiable config object
	loadWalletStack: vi.fn(async () => {
		walletLoad.calls += 1;
		if (walletLoad.fail) throw new Error('chunk failed');
		return stack;
	}),
	rememberedConnection: () => walletLoad.remembered,
	hasAuthorizedInjectedWallet: async () => walletLoad.injected,
	chain: { id: 1, name: 'Ethereum' },
	CHAIN_CONFIG: { id: 1, name: 'Ethereum' },
	getBranchContract: vi.fn(),
	getProtocolContract: vi.fn(),
	BRANCHES: [],
	getBranch: vi.fn(),
	PROTOCOL_CONTRACTS: {}
}));

// The store as the root layout starts it, for a browser that remembers a
// connection unless a test says otherwise
async function loadWallet() {
	const { wallet } = await import('#lib/stores/account/wallet.svelte.js');
	await wallet.start();
	return wallet;
}

// The stops of what a test showed, ended after it
const stops: (() => void)[] = [];

// The same, with the wallet menu on screen: it shows the account's ETH, which
// is what reads it
async function loadWalletShown() {
	const wallet = await loadWallet();
	const { show } = await import('../mocks/show.svelte.js');
	stops.push(show(() => wallet.ethBalance));
	return wallet;
}

// Mock @wagmi/core
vi.mock('@wagmi/core', () => ({
	getAccount: vi.fn(() => mockAccountState.current),
	watchAccount: vi.fn((_config, options) => {
		// Store the callback so we can trigger it in tests
		accountCallbacks.push(options.onChange);
		// Return unwatch function
		return () => {
			const index = accountCallbacks.indexOf(options.onChange);
			if (index > -1) accountCallbacks.splice(index, 1);
		};
	}),
	disconnect: vi.fn(() => Promise.resolve()),
	getBalance: vi.fn(() => Promise.resolve({ value: 1000000000000000000n })) // 1 ETH
}));

// Helper to simulate wallet connection (what AppKit does internally)
function simulateWalletConnect(address: `0x${string}`) {
	mockAccountState.current = {
		address,
		chainId: 1,
		isConnected: true,
		isConnecting: false,
		isReconnecting: false
	};
	// Trigger all registered callbacks (simulates AppKit triggering watchAccount)
	accountCallbacks.forEach((cb) => cb(mockAccountState.current));
}

// Helper to simulate wallet disconnect
function simulateWalletDisconnect() {
	mockAccountState.current = {
		address: undefined,
		chainId: undefined,
		isConnected: false,
		isConnecting: false,
		isReconnecting: false
	};
	accountCallbacks.forEach((cb) => cb(mockAccountState.current));
}

// Helper to simulate connecting state
function simulateConnecting() {
	mockAccountState.current = {
		...mockAccountState.current,
		isConnecting: true
	};
	accountCallbacks.forEach((cb) => cb(mockAccountState.current));
}

describe('Wallet Connection Integration', () => {
	beforeEach(() => {
		resetMockState();
		vi.clearAllMocks();
		Object.assign(walletLoad, { remembered: 'connected', injected: false, fail: false, calls: 0 });
	});

	afterEach(() => {
		stops.splice(0).forEach((stop) => stop());
		vi.restoreAllMocks();
	});

	describe('Wallet Store State Management', () => {
		it('initializes with disconnected state', async () => {
			vi.resetModules();
			const wallet = await loadWallet();

			expect(wallet.isConnected).toBe(false);
			expect(wallet.address).toBeUndefined();
			expect(wallet.shortAddress).toBeUndefined();
		});

		it('updates state when wallet connects via watchAccount callback', async () => {
			vi.resetModules();
			const wallet = await loadWallet();

			// Verify initial state
			expect(wallet.isConnected).toBe(false);

			// Simulate wallet connection (triggers watchAccount callback)
			// This is what AppKit does when a wallet connects
			simulateWalletConnect('0x1234567890abcdef1234567890abcdef12345678');

			// Wait for state to update
			await new Promise((resolve) => setTimeout(resolve, 10));

			expect(wallet.isConnected).toBe(true);
			expect(wallet.address).toBe('0x1234567890abcdef1234567890abcdef12345678');
			expect(wallet.shortAddress).toBe('0x1234…5678');
		});

		it('updates state when wallet disconnects', async () => {
			vi.resetModules();
			const wallet = await loadWallet();

			// First connect
			simulateWalletConnect('0x1234567890abcdef1234567890abcdef12345678');
			await new Promise((resolve) => setTimeout(resolve, 10));
			expect(wallet.isConnected).toBe(true);

			// Then disconnect
			simulateWalletDisconnect();
			await new Promise((resolve) => setTimeout(resolve, 10));

			expect(wallet.isConnected).toBe(false);
			expect(wallet.address).toBeUndefined();
			expect(wallet.shortAddress).toBeUndefined();
		});

		it('tracks connecting state', async () => {
			vi.resetModules();
			const wallet = await loadWallet();

			simulateConnecting();
			await new Promise((resolve) => setTimeout(resolve, 10));

			expect(wallet.isConnecting).toBe(true);
		});

		it('fetches the ETH balance after connection, for the menu that shows it', async () => {
			vi.resetModules();
			const { getBalance } = await import('@wagmi/core');
			const wallet = await loadWalletShown();

			simulateWalletConnect('0x1234567890abcdef1234567890abcdef12345678');
			await new Promise((resolve) => setTimeout(resolve, 50));

			expect(getBalance).toHaveBeenCalled();
			expect(wallet.ethBalance).toBe(1000000000000000000n);
			expect(wallet.formattedEthBalance).toBe('1.0000');
		});

		it('reads no balance without an account', async () => {
			vi.resetModules();
			const { getBalance } = await import('@wagmi/core');
			const wallet = await loadWallet();
			vi.mocked(getBalance).mockClear();

			wallet.refreshEthBalance();
			await settled();

			expect(getBalance).not.toHaveBeenCalled();
			expect(wallet.ethBalance).toBeUndefined();
		});

		it('shows no balance when a later read of it fails', async () => {
			vi.resetModules();
			const { getBalance } = await import('@wagmi/core');
			const wallet = await loadWalletShown();
			simulateWalletConnect('0x1234567890abcdef1234567890abcdef12345678');
			await new Promise((resolve) => setTimeout(resolve, 50));
			expect(wallet.ethBalance).toBe(1000000000000000000n);

			vi.mocked(getBalance).mockRejectedValueOnce(new Error('rpc down'));
			vi.spyOn(console, 'error').mockImplementation(() => {});
			wallet.refreshEthBalance();
			await settled();

			expect(wallet.ethBalance).toBeUndefined();
		});

		it('clears balance on disconnect', async () => {
			vi.resetModules();
			const wallet = await loadWalletShown();

			// Connect first
			simulateWalletConnect('0x1234567890abcdef1234567890abcdef12345678');
			await new Promise((resolve) => setTimeout(resolve, 50));
			expect(wallet.ethBalance).toBe(1000000000000000000n);

			// Disconnect via store method, which wagmi then reports to its watcher
			await wallet.disconnectWallet();
			simulateWalletDisconnect();

			expect(wallet.ethBalance).toBeUndefined();
		});
	});

	// AppKit and its adapter are most of the app's JavaScript; they load on
	// Connect, or at startup for a connection the browser remembers
	describe('loading the wallet stack on demand', () => {
		it('loads nothing at start for a browser with no remembered connection', async () => {
			vi.resetModules();
			walletLoad.remembered = null;
			const { watchAccount } = await import('@wagmi/core');

			const wallet = await loadWallet();

			expect(walletLoad.calls).toBe(0);
			expect(watchAccount).not.toHaveBeenCalled();
			expect(wallet.isReconnecting).toBe(false);
		});

		// AppKit used to connect such a wallet without a click
		it('loads the stack at start for an injected wallet that authorized the site', async () => {
			vi.resetModules();
			walletLoad.remembered = null;
			walletLoad.injected = true;
			const { watchAccount } = await import('@wagmi/core');

			await loadWallet();

			expect(walletLoad.calls).toBe(1);
			expect(vi.mocked(watchAccount).mock.calls[0]![0]).toBe(stack.config);
		});

		// The wallet still authorizes the site, but the user disconnected
		it('loads nothing at start after a disconnect', async () => {
			vi.resetModules();
			walletLoad.remembered = 'disconnected';
			walletLoad.injected = true;

			await loadWallet();

			expect(walletLoad.calls).toBe(0);
		});

		it('shows a remembered connection as reconnecting while the stack loads', async () => {
			vi.resetModules();
			const { wallet } = await import('#lib/stores/account/wallet.svelte.js');

			const started = wallet.start();
			expect(wallet.isReconnecting).toBe(true);

			// The wallet's config then reports for itself (here: not connected)
			await started;
			expect(wallet.isReconnecting).toBe(false);
		});

		it('loads the stack on Connect, follows it and opens the modal', async () => {
			vi.resetModules();
			walletLoad.remembered = null;
			const { watchAccount } = await import('@wagmi/core');
			const wallet = await loadWallet();

			const connecting = wallet.connect();
			expect(wallet.isConnecting).toBe(true);
			await connecting;

			expect(wallet.isConnecting).toBe(false);
			expect(stack.appKit.open).toHaveBeenCalledTimes(1);
			expect(vi.mocked(watchAccount).mock.calls[0]![0]).toBe(stack.config);

			await wallet.connect();
			expect(walletLoad.calls).toBe(1);
			expect(stack.appKit.open).toHaveBeenCalledTimes(2);
		});

		it('leaves Connect usable after a failed load', async () => {
			vi.resetModules();
			walletLoad.remembered = null;
			walletLoad.fail = true;
			vi.spyOn(console, 'error').mockImplementation(() => {});
			const wallet = await loadWallet();

			await wallet.connect();
			expect(wallet.isConnecting).toBe(false);
			expect(stack.appKit.open).not.toHaveBeenCalled();

			walletLoad.fail = false;
			await wallet.connect();
			expect(walletLoad.calls).toBe(2);
			expect(stack.appKit.open).toHaveBeenCalledTimes(1);
		});

		it("disconnects through AppKit's config", async () => {
			vi.resetModules();
			const { disconnect } = await import('@wagmi/core');
			const wallet = await loadWallet();
			simulateWalletConnect('0x1234567890abcdef1234567890abcdef12345678');

			await wallet.disconnectWallet();

			expect(disconnect).toHaveBeenCalledWith(stack.config);
		});
	});

	describe('watchAccount Integration (Critical - catches the dual-config bug)', () => {
		it('follows the account once started with a remembered connection', async () => {
			vi.resetModules();
			const { watchAccount } = await import('@wagmi/core');

			await loadWallet();

			expect(watchAccount).toHaveBeenCalled();
			expect(accountCallbacks.length).toBeGreaterThan(0);
		});

		it("watches AppKit's config, never the read config", async () => {
			vi.resetModules();
			const { watchAccount, getAccount } = await import('@wagmi/core');

			await loadWallet();

			// The read config has no connectors: watching it, the store would
			// never see AppKit connect a wallet
			expect(vi.mocked(watchAccount).mock.calls[0]![0]).toBe(stack.config);
			expect(vi.mocked(getAccount).mock.calls[0]![0]).toBe(stack.config);
		});

		it('responds to account changes from external sources (simulating AppKit)', async () => {
			vi.resetModules();
			const wallet = await loadWallet();

			// This simulates what happens when AppKit connects a wallet:
			// AppKit updates the wagmiConfig state, which triggers watchAccount callbacks
			expect(wallet.isConnected).toBe(false);

			// Simulate AppKit connecting (triggers our callback)
			simulateWalletConnect('0xabcdef1234567890abcdef1234567890abcdef12');
			await new Promise((resolve) => setTimeout(resolve, 10));

			// Our store should have updated - this would fail with the dual-config bug
			expect(wallet.isConnected).toBe(true);
			expect(wallet.address).toBe('0xabcdef1234567890abcdef1234567890abcdef12');
			expect(wallet.shortAddress).toBe('0xabcd…ef12');
		});
	});

	describe('Edge Cases', () => {
		it('handles rapid connect/disconnect cycles', async () => {
			vi.resetModules();
			const wallet = await loadWallet();

			// Rapid state changes
			simulateWalletConnect('0x1111111111111111111111111111111111111111');
			simulateWalletDisconnect();
			simulateWalletConnect('0x2222222222222222222222222222222222222222');

			await new Promise((resolve) => setTimeout(resolve, 50));

			// Should end up connected with the last address
			expect(wallet.isConnected).toBe(true);
			expect(wallet.address).toBe('0x2222222222222222222222222222222222222222');
		});

		it('handles address change without disconnect (account switch)', async () => {
			vi.resetModules();
			const wallet = await loadWallet();

			// Connect with first address
			simulateWalletConnect('0x1111111111111111111111111111111111111111');
			await new Promise((resolve) => setTimeout(resolve, 10));
			expect(wallet.address).toBe('0x1111111111111111111111111111111111111111');

			// Change to second address (account switch in wallet)
			simulateWalletConnect('0x2222222222222222222222222222222222222222');
			await new Promise((resolve) => setTimeout(resolve, 10));

			expect(wallet.isConnected).toBe(true);
			expect(wallet.address).toBe('0x2222222222222222222222222222222222222222');
			expect(wallet.shortAddress).toBe('0x2222…2222');
		});

		// A's balance landing after B's showed A's ETH for B
		it('ignores the previous account’s balance when it lands after the current one’s', async () => {
			vi.resetModules();
			const A = '0x1111111111111111111111111111111111111111';
			const B = '0x2222222222222222222222222222222222222222';
			const { getBalance } = await import('@wagmi/core');
			const balanceMock = vi.mocked(getBalance);
			const defaultBalance = balanceMock.getMockImplementation()!;
			let releaseA!: (value: { value: bigint }) => void;
			balanceMock.mockImplementation(((_config: unknown, { address }: { address: string }) =>
				address === A
					? new Promise((resolve) => (releaseA = resolve))
					: Promise.resolve({ value: 2n })) as unknown as typeof getBalance);
			try {
				const wallet = await loadWalletShown();

				simulateWalletConnect(A);
				await new Promise((resolve) => setTimeout(resolve, 10));
				simulateWalletConnect(B);
				await new Promise((resolve) => setTimeout(resolve, 10));
				releaseA({ value: 1n });
				await new Promise((resolve) => setTimeout(resolve, 10));

				expect(wallet.ethBalance).toBe(2n);
			} finally {
				balanceMock.mockImplementation(defaultBalance);
			}
		});

		// The balance feeds the gas checks on the borrow and multiply pages:
		// until B's landed, A's ETH stood for B's
		it('drops the previous account’s balance at once on a switch', async () => {
			vi.resetModules();
			const A = '0x1111111111111111111111111111111111111111';
			const B = '0x2222222222222222222222222222222222222222';
			const { getBalance } = await import('@wagmi/core');
			const balanceMock = vi.mocked(getBalance);
			const defaultBalance = balanceMock.getMockImplementation()!;
			let releaseB!: (value: { value: bigint }) => void;
			balanceMock.mockImplementation(((_config: unknown, { address }: { address: string }) =>
				address === B
					? new Promise((resolve) => (releaseB = resolve))
					: Promise.resolve({ value: 1n })) as unknown as typeof getBalance);
			try {
				const wallet = await loadWalletShown();
				simulateWalletConnect(A);
				await new Promise((resolve) => setTimeout(resolve, 10));
				expect(wallet.ethBalance).toBe(1n);

				simulateWalletConnect(B);
				await new Promise((resolve) => setTimeout(resolve, 10));
				expect(wallet.ethBalance).toBeUndefined();

				releaseB({ value: 2n });
				await new Promise((resolve) => setTimeout(resolve, 10));
				expect(wallet.ethBalance).toBe(2n);
			} finally {
				balanceMock.mockImplementation(defaultBalance);
			}
		});

		it('keeps the balance through a network switch, which is the same account', async () => {
			vi.resetModules();
			const wallet = await loadWalletShown();
			simulateWalletConnect('0x1111111111111111111111111111111111111111');
			await new Promise((resolve) => setTimeout(resolve, 50));
			expect(wallet.ethBalance).toBe(1000000000000000000n);

			mockAccountState.current = { ...mockAccountState.current, chainId: 10 };
			accountCallbacks.forEach((cb) => cb(mockAccountState.current));

			expect(wallet.ethBalance).toBe(1000000000000000000n);
		});

		it('clears the balance when the wallet itself disconnects', async () => {
			vi.resetModules();
			const wallet = await loadWalletShown();
			simulateWalletConnect('0x1111111111111111111111111111111111111111');
			await new Promise((resolve) => setTimeout(resolve, 50));
			expect(wallet.ethBalance).toBe(1000000000000000000n);

			simulateWalletDisconnect();
			await new Promise((resolve) => setTimeout(resolve, 10));

			expect(wallet.ethBalance).toBeUndefined();
		});

		it('handles chain ID changes', async () => {
			vi.resetModules();
			const wallet = await loadWallet();

			// Connect on chain 1
			mockAccountState.current = {
				address: '0x1234567890abcdef1234567890abcdef12345678',
				chainId: 1,
				isConnected: true,
				isConnecting: false,
				isReconnecting: false
			};
			accountCallbacks.forEach((cb) => cb(mockAccountState.current));
			await new Promise((resolve) => setTimeout(resolve, 10));

			expect(wallet.chainId).toBe(1);

			// Switch to chain 137 (Polygon)
			mockAccountState.current.chainId = 137;
			accountCallbacks.forEach((cb) => cb(mockAccountState.current));
			await new Promise((resolve) => setTimeout(resolve, 10));

			expect(wallet.chainId).toBe(137);
		});

		it('handles reconnecting state', async () => {
			vi.resetModules();
			const wallet = await loadWallet();

			mockAccountState.current = {
				address: '0x1234567890abcdef1234567890abcdef12345678',
				chainId: 1,
				isConnected: false,
				isConnecting: false,
				isReconnecting: true
			};
			accountCallbacks.forEach((cb) => cb(mockAccountState.current));
			await new Promise((resolve) => setTimeout(resolve, 10));

			expect(wallet.isReconnecting).toBe(true);
		});
	});

	// Stores that hold one account's data clear it through this; a network
	// switch keeps the account, and what the app reads for it comes from the
	// configured chain anyway
	describe('account change subscribers', () => {
		it('are called on connect, switch and disconnect, but not on a network switch', async () => {
			vi.resetModules();
			const wallet = await loadWallet();
			const onAccountChange = vi.fn();
			wallet.onAccountChange(onAccountChange);

			simulateWalletConnect('0x1111111111111111111111111111111111111111');
			expect(onAccountChange).toHaveBeenCalledTimes(1);

			mockAccountState.current = { ...mockAccountState.current, chainId: 137 };
			accountCallbacks.forEach((cb) => cb(mockAccountState.current));
			simulateConnecting();
			expect(onAccountChange).toHaveBeenCalledTimes(1);

			simulateWalletConnect('0x2222222222222222222222222222222222222222');
			expect(onAccountChange).toHaveBeenCalledTimes(2);

			simulateWalletDisconnect();
			expect(onAccountChange).toHaveBeenCalledTimes(3);
		});

		it('see the new address when called', async () => {
			vi.resetModules();
			const wallet = await loadWallet();
			const seen: (string | undefined)[] = [];
			wallet.onAccountChange(() => seen.push(wallet.address));

			simulateWalletConnect('0x1111111111111111111111111111111111111111');

			expect(seen).toEqual(['0x1111111111111111111111111111111111111111']);
		});
	});

	describe('Derived State', () => {
		it('correctly formats short address', async () => {
			vi.resetModules();
			const wallet = await loadWallet();

			simulateWalletConnect('0xabcdef1234567890abcdef1234567890abcdef12');
			await new Promise((resolve) => setTimeout(resolve, 10));

			// First 6 chars + ... + last 4 chars
			expect(wallet.shortAddress).toBe('0xabcd…ef12');
		});

		it('correctly formats ETH balance', async () => {
			vi.resetModules();
			const wallet = await loadWalletShown();

			simulateWalletConnect('0x1234567890abcdef1234567890abcdef12345678');
			await new Promise((resolve) => setTimeout(resolve, 50));

			// 1 ETH = 1000000000000000000 wei
			expect(wallet.formattedEthBalance).toBe('1.0000');
		});

		it('returns undefined for formatted balance when not connected', async () => {
			vi.resetModules();
			const wallet = await loadWallet();

			expect(wallet.formattedEthBalance).toBeUndefined();
		});
	});
});

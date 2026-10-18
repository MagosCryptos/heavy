import { getAccount, watchAccount, disconnect, getBalance } from '@wagmi/core';
import type { Address } from '#lib/types/index.js';
import {
	wagmiConfig,
	loadWalletStack,
	rememberedConnection,
	hasAuthorizedInjectedWallet,
	type WalletStack
} from '#lib/web3/index.js';
import { createSequenceGuard } from '#lib/utils/sequenceGuard.js';
import { shortAddress as short } from '#lib/utils/format.js';

// Svelte 5 runes-based wallet store
class WalletStore {
	// Core state
	address = $state<Address | undefined>(undefined);
	chainId = $state<number | undefined>(undefined);
	isConnected = $state(false);
	isConnecting = $state(false);
	isReconnecting = $state(false);

	// Balance state
	ethBalance = $state<bigint | undefined>(undefined);
	ethBalanceLoading = $state(false);

	// Derived state
	shortAddress = $derived(this.address ? short(this.address) : undefined);

	formattedEthBalance = $derived(
		this.ethBalance !== undefined ? (Number(this.ethBalance) / 1e18).toFixed(4) : undefined
	);

	// Latest-wins guard so a slow balance fetch for a prior address can't
	// overwrite a newer one on rapid account changes.
	#balanceGuard = createSequenceGuard();

	// Subscribers notified when the signer or network actually changes.
	// Anything holding work prepared for a specific account/chain (an in-flight
	// transaction flow) needs to abandon it rather than carry it over to a
	// different wallet — see txContext. A plain callback registry keeps the
	// dependency one-way (transactions -> stores) with no import cycle.
	#contextChangeCallbacks = new Set<() => void>();

	// Subscribers notified when the account changes, disconnects included, but
	// not on a network switch: what the app reads per account comes from the
	// configured chain, whatever network the wallet is on.
	#accountChangeCallbacks = new Set<() => void>();

	/**
	 * Subscribe to signer/network changes. Returns an unsubscribe function.
	 */
	onContextChange(callback: () => void): () => void {
		this.#contextChangeCallbacks.add(callback);
		return () => this.#contextChangeCallbacks.delete(callback);
	}

	/**
	 * Subscribe to account changes, called before any effect sees the new
	 * address. Returns an unsubscribe function.
	 */
	onAccountChange(callback: () => void): () => void {
		this.#accountChangeCallbacks.add(callback);
		return () => this.#accountChangeCallbacks.delete(callback);
	}

	// The wallet stack (AppKit and its wagmi config), loaded on first use
	#stack: Promise<WalletStack | null> | null = null;

	/**
	 * Called once by the root layout. A connection the browser remembers loads
	 * the wallet stack now, so AppKit reconnects it. With nothing remembered, so
	 * does an injected wallet that already authorized this site, which AppKit
	 * connected without a click; after a disconnect, nothing does. Otherwise
	 * the stack waits for Connect. Resolves once the store follows the wallet's
	 * account, or when there is nothing to reconnect.
	 */
	async start(): Promise<void> {
		const remembered = rememberedConnection();
		if (remembered === 'connected') {
			this.isReconnecting = true;
			await this.attach();
		} else if (remembered === null && (await hasAuthorizedInjectedWallet())) {
			await this.attach();
		}
	}

	/** Load the wallet stack, once, and follow the account in its config */
	private attach(): Promise<WalletStack | null> {
		this.#stack ??= loadWalletStack().then(
			(stack) => {
				this.follow(stack);
				return stack;
			},
			(error: unknown) => {
				console.error('Failed to load the wallet connection:', error);
				this.#stack = null;
				this.isConnecting = false;
				this.isReconnecting = false;
				return null;
			}
		);
		return this.#stack;
	}

	private follow(stack: WalletStack) {
		const account = getAccount(stack.config);
		this.updateFromAccount(account);
		// Fetch the balance for an account the config already reports (a
		// reconnect): a later onChange may never fire for it.
		if (account.isConnected && account.address) this.fetchEthBalance();

		// Watch for account changes, for the app's lifetime (the store is a
		// singleton)
		watchAccount(stack.config, {
			onChange: (account) => {
				this.updateFromAccount(account);
				if (account.isConnected && account.address) this.fetchEthBalance();
			}
		});
	}

	private updateFromAccount(account: ReturnType<typeof getAccount>) {
		// Compare before assigning: wagmi fires onChange for status-only
		// transitions (connecting -> reconnecting) where the signer and network
		// are unchanged, and those must not abandon an in-flight flow.
		const accountChanged = this.address?.toLowerCase() !== account.address?.toLowerCase();
		const signerChanged = accountChanged || this.chainId !== account.chainId;

		this.address = account.address;
		this.chainId = account.chainId;
		this.isConnected = account.isConnected;
		this.isConnecting = account.isConnecting;
		this.isReconnecting = account.isReconnecting;

		if (accountChanged) {
			// The previous account's ETH is not this one's. The balance gates
			// the gas checks on the borrow and multiply pages, so it goes at
			// once rather than when the new account's lands (a disconnect from
			// the wallet itself never fetches one).
			this.#balanceGuard.invalidate();
			this.ethBalance = undefined;
			this.ethBalanceLoading = false;
		}
		if (signerChanged) {
			for (const callback of this.#contextChangeCallbacks) callback();
		}
		if (accountChanged) {
			for (const callback of this.#accountChangeCallbacks) callback();
		}
	}

	/**
	 * Open the wallet connection modal, loading the wallet stack first if needed
	 */
	async connect() {
		// The button says "Connecting..." while the stack loads; from there the
		// modal shows its own progress
		this.isConnecting = true;
		const stack = await this.attach();
		this.isConnecting = false;
		stack?.appKit?.open();
	}

	/**
	 * Disconnect the wallet
	 */
	async disconnectWallet() {
		const stack = await this.#stack;
		if (stack) await disconnect(stack.config);
		this.#balanceGuard.invalidate();
		this.ethBalance = undefined;
	}

	/**
	 * Fetch ETH balance for connected address
	 */
	async fetchEthBalance() {
		if (!this.address) {
			this.#balanceGuard.invalidate();
			this.ethBalance = undefined;
			return;
		}

		const token = this.#balanceGuard.next();
		this.ethBalanceLoading = true;
		try {
			const balance = await getBalance(wagmiConfig, {
				address: this.address
			});
			if (!this.#balanceGuard.isCurrent(token)) return;
			this.ethBalance = balance.value;
		} catch (error) {
			if (!this.#balanceGuard.isCurrent(token)) return;
			console.error('Failed to fetch ETH balance:', error);
			this.ethBalance = undefined;
		} finally {
			if (this.#balanceGuard.isCurrent(token)) this.ethBalanceLoading = false;
		}
	}
}

// Export singleton instance
export const wallet = new WalletStore();

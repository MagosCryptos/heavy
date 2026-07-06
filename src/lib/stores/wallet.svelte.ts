import { getAccount, watchAccount, disconnect, getBalance } from '@wagmi/core';
import type { Address } from '$lib/types';
import { wagmiConfig, openWalletModal } from '$lib/web3';
import { createSequenceGuard } from '$lib/utils/sequenceGuard';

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
	shortAddress = $derived(
		this.address ? `${this.address.slice(0, 6)}...${this.address.slice(-4)}` : undefined
	);

	formattedEthBalance = $derived(
		this.ethBalance !== undefined ? (Number(this.ethBalance) / 1e18).toFixed(4) : undefined
	);

	private unwatch: (() => void) | undefined;

	// Latest-wins guard so a slow balance fetch for a prior address can't
	// overwrite a newer one on rapid account changes.
	#balanceGuard = createSequenceGuard();

	constructor() {
		// Initialize only in browser
		if (typeof window !== 'undefined') {
			this.init();
		}
	}

	private init() {
		// Get initial account state
		const account = getAccount(wagmiConfig);
		this.updateFromAccount(account);
		// Fetch the balance for an account already connected at construction
		// (reconnect) — otherwise balance depends solely on a later onChange that
		// may never fire if wagmi reports the account synchronously here.
		if (account.isConnected && account.address) {
			this.fetchEthBalance();
		}

		// Watch for account changes
		this.unwatch = watchAccount(wagmiConfig, {
			onChange: (account) => {
				this.updateFromAccount(account);
				// Fetch balance when connected
				if (account.isConnected && account.address) {
					this.fetchEthBalance();
				}
			}
		});
	}

	private updateFromAccount(account: ReturnType<typeof getAccount>) {
		this.address = account.address;
		this.chainId = account.chainId;
		this.isConnected = account.isConnected;
		this.isConnecting = account.isConnecting;
		this.isReconnecting = account.isReconnecting;
	}

	/**
	 * Open the wallet connection modal
	 */
	connect() {
		openWalletModal();
	}

	/**
	 * Disconnect the wallet
	 */
	async disconnectWallet() {
		await disconnect(wagmiConfig);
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

	/**
	 * Cleanup - call when component unmounts
	 */
	destroy() {
		if (this.unwatch) {
			this.unwatch();
		}
	}
}

// Export singleton instance
export const wallet = new WalletStore();

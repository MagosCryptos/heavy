import { getAccount, watchAccount, disconnect } from '@wagmi/core';
import type { Address, BranchId } from '#lib/types/index.js';
import {
	readBoldBalance,
	readCollateralBalance,
	readEthBalance,
	readLqtyBalance,
	loadWalletStack,
	rememberedConnection,
	hasAuthorizedInjectedWallet,
	type WalletStack
} from '#lib/internals/web3/index.js';
import { BRANCHES } from '#lib/internals/web3/env.js';
import { Web3Value } from '#lib/query/index.js';
import { shortAddress as short } from '#lib/utils/format.js';

// Svelte 5 runes-based wallet state object
class Wallet {
	// Core state
	address = $state<Address | undefined>(undefined);
	chainId = $state<number | undefined>(undefined);
	isConnected = $state(false);
	isConnecting = $state(false);
	isReconnecting = $state(false);

	// The connected account's ETH, read once a block while something shows it
	// (the wallet menu does) and after each mined step (`refreshEthBalance`):
	// the same read as the ETH branch's collateral balance on a form, so the
	// two are one value. Another account's is never shown as this one's. A
	// failed read leaves nothing, since the borrow and multiply pages check
	// gas against it.
	#balance = new Web3Value({
		label: 'fetch ETH balance',
		read: readEthBalance,
		of: () => (this.address ? [this.address] : null),
		dropOnFailure: true
	});

	/** A getter: reading it shows the balance (Web3Value) */
	get ethBalance(): bigint | undefined {
		return this.#balance.current ?? undefined;
	}

	// What the connected account holds of the tokens the forms spend: BOLD,
	// LQTY and each branch's collateral (native ETH on the ETH branch, which
	// is opened through the raw-ETH zapper, the branch's token otherwise).
	// Each is read once a block while a form shows it, since a transfer from
	// elsewhere changes it, and after a transaction; null with no account,
	// and until it is read.
	#bold = new Web3Value({
		label: 'fetch BOLD balance',
		read: readBoldBalance,
		of: () => (this.address ? [this.address] : null)
	});
	#lqty = new Web3Value({
		label: 'fetch LQTY balance',
		read: readLqtyBalance,
		of: () => (this.address ? [this.address] : null)
	});
	#collateral = BRANCHES.map(
		(branch) =>
			new Web3Value({
				label: `fetch ${branch.symbol} balance`,
				read: readCollateralBalance,
				of: () => (this.address ? [branch.id, this.address] : null)
			})
	);

	// Getters, not $deriveds: a form that reads one shows the balance (Web3Value)

	get boldBalance(): bigint | null {
		return this.#bold.current;
	}

	get lqtyBalance(): bigint | null {
		return this.#lqty.current;
	}

	collateralBalance(branchId: BranchId): bigint | null {
		return this.#collateral[branchId]?.current ?? null;
	}

	/** The BOLD the account holds as the chain says now, for a form about to spend it; throws when it can't be read */
	freshBoldBalance(): Promise<bigint> {
		return this.#bold.freshValue();
	}

	// Derived state
	shortAddress = $derived(this.address ? short(this.address) : undefined);

	get formattedEthBalance(): string | undefined {
		const balance = this.ethBalance;
		return balance !== undefined ? (Number(balance) / 1e18).toFixed(4) : undefined;
	}

	// Subscribers notified when the signer or network actually changes.
	// Anything holding work prepared for a specific account/chain (an in-flight
	// transaction flow) needs to abandon it rather than carry it over to a
	// different wallet — see txContext. A plain callback registry keeps the
	// dependency one-way (transactions -> state objects) with no import cycle.
	#contextChangeCallbacks = new Set<() => void>();

	/**
	 * Subscribe to signer/network changes. Returns an unsubscribe function.
	 */
	onContextChange(callback: () => void): () => void {
		this.#contextChangeCallbacks.add(callback);
		return () => this.#contextChangeCallbacks.delete(callback);
	}

	// The wallet stack (AppKit and its wagmi config), loaded on first use
	#stack: Promise<WalletStack | null> | null = null;

	/**
	 * Called once by the root layout. A connection the browser remembers loads
	 * the wallet stack now, so AppKit reconnects it. With nothing remembered, so
	 * does an injected wallet that already authorized this site, which AppKit
	 * connected without a click; after a disconnect, nothing does. Otherwise
	 * the stack waits for Connect. Resolves once the state object follows the wallet's
	 * account, or when there is nothing to reconnect.
	 */
	async start(): Promise<void> {
		const remembered = rememberedConnection();
		if (remembered === 'connected') {
			this.isReconnecting = true;
			await this.#attach();
		} else if (remembered === null && (await hasAuthorizedInjectedWallet())) {
			await this.#attach();
		}
	}

	/** Load the wallet stack, once, and follow the account in its config */
	#attach(): Promise<WalletStack | null> {
		this.#stack ??= loadWalletStack().then(
			(stack) => {
				this.#follow(stack);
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

	#follow(stack: WalletStack) {
		const account = getAccount(stack.config);
		this.#updateFromAccount(account);
		// Watch for account changes, for the app's lifetime (the state object is a
		// singleton)
		watchAccount(stack.config, {
			onChange: (account) => this.#updateFromAccount(account)
		});
	}

	#updateFromAccount(account: ReturnType<typeof getAccount>) {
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

		if (signerChanged) {
			for (const callback of this.#contextChangeCallbacks) callback();
		}
	}

	/**
	 * Open the wallet connection modal, loading the wallet stack first if needed
	 */
	async connect() {
		// The button says "Connecting..." while the stack loads; from there the
		// modal shows its own progress
		this.isConnecting = true;
		const stack = await this.#attach();
		this.isConnecting = false;
		stack?.appKit?.open();
	}

	/**
	 * Disconnect the wallet
	 */
	async disconnectWallet() {
		const stack = await this.#stack;
		if (stack) await disconnect(stack.config);
	}

	/** Read the connected account's ETH again, without waiting: a transaction was mined, so gas was spent */
	refreshEthBalance(): void {
		this.#balance.refresh();
	}
}

// Export singleton instance
export const wallet = new Wallet();

// Loads the wallet connection stack (appkit.ts) on first use. It is most of
// the app's JavaScript, and reads don't need it: they go through the plain
// config in config.ts. The wallet store loads it when the user clicks
// Connect, or at startup when the browser remembers a connection, so that
// connection comes back.

import type { Config } from '@wagmi/core';
import type { createWalletStack } from './appkit.js';

export type WalletStack = ReturnType<typeof createWalletStack>;

let stack: WalletStack | null = null;
let loading: Promise<WalletStack> | null = null;

/** The stack, loading it on the first call. A failed load is tried again on the next call. */
export function loadWalletStack(): Promise<WalletStack> {
	loading ??= import('./appkit.js')
		.then((module) => (stack = module.createWalletStack()))
		.catch((error: unknown) => {
			loading = null;
			throw error;
		});
	return loading;
}

/**
 * The wallet's wagmi config once the stack has loaded, otherwise null. A
 * write can only follow a connection, so by then it has loaded.
 */
export function loadedWalletConfig(): Config | null {
	return stack?.config ?? null;
}

// What AppKit and wagmi leave in localStorage while a wallet is connected.
// AppKit sets connection_status to 'disconnected' on a disconnect.
const CONNECTED_STATUS_KEY = '@appkit/connection_status';
const CONNECTOR_ID_KEY = '@appkit/eip155:connected_connector_id';

/**
 * What the browser remembers of the wallet connection: 'connected' (AppKit
 * reconnects it once loaded), 'disconnected' (the user disconnected; AppKit
 * won't reconnect, so neither does the app), or null when nothing is stored
 * or storage can't be read. A wrong 'connected' only loads the stack early,
 * as before lazy loading.
 */
export function rememberedConnection(): 'connected' | 'disconnected' | null {
	try {
		const storage = window.localStorage;
		const status = storage.getItem(CONNECTED_STATUS_KEY);
		if (status === 'disconnected') return 'disconnected';
		if (status === 'connected' || storage.getItem(CONNECTOR_ID_KEY)) return 'connected';
		return null;
	} catch {
		return null;
	}
}

interface Eip1193Provider {
	request(args: { method: string }): Promise<unknown>;
}

// How long injected wallets get to announce themselves and answer
const INJECTED_TIMEOUT_MS = 1000;

/**
 * Whether an injected wallet already has an account authorized for this site,
 * which AppKit used to connect without a click. eth_accounts never prompts.
 * Wallets announce themselves through EIP-6963; window.ethereum covers the
 * ones that don't.
 */
export async function hasAuthorizedInjectedWallet(): Promise<boolean> {
	if (typeof window === 'undefined') return false;
	const providers = new Set<Eip1193Provider>();
	const onAnnounce = (event: Event) => {
		const provider = (event as CustomEvent<{ provider?: Eip1193Provider }>).detail?.provider;
		if (provider) providers.add(provider);
	};
	window.addEventListener('eip6963:announceProvider', onAnnounce);
	window.dispatchEvent(new Event('eip6963:requestProvider'));
	window.removeEventListener('eip6963:announceProvider', onAnnounce);
	// Wallet libraries type `window.ethereum` in their own global declarations,
	// which this narrower type no longer overlaps under exactOptionalPropertyTypes
	const legacy = (window as unknown as { ethereum?: Eip1193Provider }).ethereum;
	if (legacy) providers.add(legacy);

	const authorized = async (provider: Eip1193Provider) => {
		const accounts = await Promise.race([
			provider.request({ method: 'eth_accounts' }),
			new Promise((resolve) => setTimeout(() => resolve([]), INJECTED_TIMEOUT_MS))
		]);
		return Array.isArray(accounts) && accounts.length > 0;
	};
	const answers = await Promise.allSettled([...providers].map(authorized));
	return answers.some((answer) => answer.status === 'fulfilled' && answer.value);
}

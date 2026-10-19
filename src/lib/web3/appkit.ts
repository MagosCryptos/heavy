// The wallet connection stack: AppKit, its wagmi adapter and, through them,
// WalletConnect and the Coinbase/Base SDKs. Most of the app's JavaScript is
// here, so nothing imports this module statically: walletStack.ts loads it on
// demand.

import { createAppKit } from '@reown/appkit';
import { WagmiAdapter } from '@reown/appkit-adapter-wagmi';
import type { AppKitNetwork } from '@reown/appkit/networks';
import { http } from 'viem';
import { chain, CHAIN_CONFIG } from './config.js';
import { WALLET_CONNECT_PROJECT_ID } from './env.js';
import { asset } from '$app/paths';

// @reown/appkit-common bundles its own copy of viem, so our Chain and its
// AppKitNetwork are structurally identical but nominally distinct types.
// Type-only cast; do NOT dedupe/pin viem for this — changing installed deps
// carries runtime risk.
const appKitChain = chain as unknown as AppKitNetwork;

/**
 * What wallets show for the app in their connection prompt. The icon URL
 * must be absolute, since the wallet fetches it from its own context, and
 * must carry the base path so it also resolves under an IPFS gateway prefix.
 */
export function getAppMetadata() {
	const here = typeof window !== 'undefined' ? window.location.href : 'https://magoscryptos.com/';
	return {
		name: 'MagosCryptos',
		description: 'Liquity V2 Interface - Borrow BOLD stablecoins against ETH and LSTs',
		url: new URL(here).origin,
		icons: [new URL(asset('favicon.svg'), here).href]
	};
}

/**
 * Create the adapter and AppKit. The adapter makes its own wagmi config, which
 * holds the wallet connection; the app signs through it and reads through the
 * plain config in config.ts. Its transport is the configured RPC, which the
 * adapter backs with WalletConnect's RPC, as the read config does.
 */
export function createWalletStack() {
	const wagmiAdapter = new WagmiAdapter({
		projectId: WALLET_CONNECT_PROJECT_ID,
		networks: [appKitChain],
		transports: { [chain.id]: http(CHAIN_CONFIG.rpcUrl) }
	});

	// WagmiAdapter declares `namespace: ChainNamespace | undefined` where
	// createAppKit's adapter type has an optional `namespace`, which
	// exactOptionalPropertyTypes tells apart. It is the adapter AppKit ships
	// for wagmi, so only the declaration differs.
	const adapters = [wagmiAdapter] as NonNullable<Parameters<typeof createAppKit>[0]['adapters']>;

	const appKit = WALLET_CONNECT_PROJECT_ID
		? createAppKit({
				adapters,
				projectId: WALLET_CONNECT_PROJECT_ID,
				networks: [appKitChain],
				metadata: getAppMetadata(),
				themeMode: 'light',
				// The app uses AppKit to connect a wallet, and nothing else. Every
				// feature is on unless switched off here (Reown's project config
				// leaves swaps, on-ramp and activity to these flags), and the
				// account modal would offer Swap, Fund wallet, Send, Receive and
				// Activity. A swap's calldata comes from Reown's backend and is
				// signed under this origin, outside sendChecked and the
				// transaction modal.
				features: {
					swaps: false,
					onramp: false,
					send: false,
					receive: false,
					history: false,
					analytics: false,
					email: false,
					socials: false
				}
			})
		: null;

	return { config: wagmiAdapter.wagmiConfig, appKit };
}

import { createAppKit } from '@reown/appkit';
import { WagmiAdapter } from '@reown/appkit-adapter-wagmi';
import type { AppKitNetwork } from '@reown/appkit/networks';
import { http } from 'viem';
import { chain, CHAIN_CONFIG } from './config';
import { WALLET_CONNECT_PROJECT_ID } from './env';

// @reown/appkit-common bundles its own copy of viem, so our Chain and its
// AppKitNetwork are structurally identical but nominally distinct types.
// Type-only cast; do NOT dedupe/pin viem for this — changing installed deps
// carries runtime risk.
const appKitChain = chain as unknown as AppKitNetwork;

// Create the Wagmi adapter for AppKit
// This adapter creates its own wagmiConfig internally which we must use.
// Reads go to PUBLIC_CHAIN_RPC_URL. Without an explicit transport, AppKit puts
// its own RPC (rpc.walletconnect.org, metered against our project ID) in front
// of the configured one on every chain it supports, mainnet and Sepolia
// included, so all reads went there and failed over only when it rejected
// them. AppKit still adds its RPC behind this transport as the fallback.
const wagmiAdapter = new WagmiAdapter({
	projectId: WALLET_CONNECT_PROJECT_ID,
	networks: [appKitChain],
	transports: { [chain.id]: http(CHAIN_CONFIG.rpcUrl) }
});

// Export the wagmiConfig from the adapter - this is the one that gets updated when wallet connects
export const wagmiConfig = wagmiAdapter.wagmiConfig;

// Metadata for the app
const metadata = {
	name: 'MagosCryptos',
	description: 'Liquity V2 Interface - Borrow BOLD stablecoins against ETH and LSTs',
	url: typeof window !== 'undefined' ? window.location.origin : 'https://magoscryptos.com',
	icons: ['/favicon.svg']
};

// Create AppKit instance (only in browser)
let appKitInstance: ReturnType<typeof createAppKit> | null = null;

export function getAppKit() {
	if (typeof window === 'undefined') {
		return null;
	}

	if (!appKitInstance && WALLET_CONNECT_PROJECT_ID) {
		appKitInstance = createAppKit({
			adapters: [wagmiAdapter],
			projectId: WALLET_CONNECT_PROJECT_ID,
			networks: [appKitChain],
			metadata,
			themeMode: 'light',
			features: {
				analytics: false,
				email: false,
				socials: false
			}
		});
	}

	return appKitInstance;
}

// Helper to open the wallet modal
export function openWalletModal() {
	const appKit = getAppKit();
	if (appKit) {
		appKit.open();
	}
}

// Helper to close the wallet modal
export function closeWalletModal() {
	const appKit = getAppKit();
	if (appKit) {
		appKit.close();
	}
}

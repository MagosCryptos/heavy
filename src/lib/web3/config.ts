import { createConfig, type CreateConnectorFn } from '@wagmi/core';
import { fallback, http, type Chain, type Transport } from 'viem';
import { CHAIN_CONFIG, WALLET_CONNECT_PROJECT_ID } from './env';

// Multicall3 sits at the same address on mainnet and nearly every other
// chain. Without it on the chain object, viem has nothing to batch through
// and wagmi's readContracts sends one eth_call per contract call.
const MULTICALL3_ADDRESS = '0xcA11bde05977b3631167028862bE2a173976CA11';
const MAINNET_MULTICALL3_BLOCK = 14353601;

// Define the chain from environment config
export const chain: Chain = {
	id: CHAIN_CONFIG.id,
	name: CHAIN_CONFIG.name,
	nativeCurrency: {
		name: CHAIN_CONFIG.currency.name,
		symbol: CHAIN_CONFIG.currency.symbol,
		decimals: CHAIN_CONFIG.currency.decimals
	},
	rpcUrls: {
		default: {
			http: [CHAIN_CONFIG.rpcUrl]
		}
	},
	blockExplorers: CHAIN_CONFIG.blockExplorer
		? {
				default: {
					name: CHAIN_CONFIG.blockExplorer.name,
					url: CHAIN_CONFIG.blockExplorer.url
				}
			}
		: undefined,
	contracts: {
		multicall3: {
			address: MULTICALL3_ADDRESS,
			...(CHAIN_CONFIG.id === 1 ? { blockCreated: MAINNET_MULTICALL3_BLOCK } : {})
		}
	}
};

// Chains WalletConnect's RPC serves, of the ones this app is deployed to
const WALLETCONNECT_RPC_CHAINS = [1, 11155111];

/**
 * Reads go to PUBLIC_CHAIN_RPC_URL, with WalletConnect's RPC behind it as the
 * fallback, the transport AppKit's adapter used to build. Without the
 * explicit http() first, AppKit put its own RPC (metered against the
 * project ID) in front of the configured one.
 */
export function readTransport(): Transport {
	const primary = http(CHAIN_CONFIG.rpcUrl);
	if (!WALLET_CONNECT_PROJECT_ID || !WALLETCONNECT_RPC_CHAINS.includes(CHAIN_CONFIG.id)) {
		return primary;
	}
	const url = new URL('https://rpc.walletconnect.org/v1/');
	url.searchParams.set('chainId', `eip155:${CHAIN_CONFIG.id}`);
	url.searchParams.set('projectId', WALLET_CONNECT_PROJECT_ID);
	return fallback([primary, http(url.toString())]);
}

/**
 * The config every read, simulation and receipt wait uses. It has no
 * connectors: the wallet connection lives in AppKit's own config, which loads
 * on demand (walletStack.ts) and is used only to sign. Storage is off because
 * both configs default to the same localStorage key, and this one would
 * overwrite the connection the wallet's config remembers.
 */
export const wagmiConfig = createConfig({
	chains: [chain],
	transports: { [chain.id]: readTransport() },
	connectors: [] as CreateConnectorFn[],
	multiInjectedProviderDiscovery: false,
	storage: null
});

export { CHAIN_CONFIG };

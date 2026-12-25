import { createConfig, type CreateConnectorFn } from '@wagmi/core';
import { http, type Chain, type Transport } from 'viem';
import {
	CHAIN_CONFIG,
	WALLET_CONNECT_PROJECT_ID,
	WALLETCONNECT_RPC_ORIGIN,
	hasWalletConnectReadFallback
} from './env.js';
import { BLOCK_TIME_MS, NETWORK_TIMEOUT_MS } from '#lib/utils/timing.js';
import { readFallback } from './readFallback.js';
import { reportingOutcomes } from './rpcStatus.js';

// Multicall3 sits at the same address on mainnet and nearly every other
// chain. Without it on the chain object there is nothing to batch through, and
// every contract call is an eth_call of its own.
export const MULTICALL3_ADDRESS = '0xcA11bde05977b3631167028862bE2a173976CA11';
const MAINNET_MULTICALL3_BLOCK = 14353601;

// Define the chain from environment config
export const chain: Chain = {
	id: CHAIN_CONFIG.id,
	name: CHAIN_CONFIG.name,
	// How often the chain can hold something new: the web3state layer goes by
	// it (each block's beat, how long an answer is one), and so does viem
	blockTime: BLOCK_TIME_MS,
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

/**
 * Reads go to PUBLIC_CHAIN_RPC_URL, with WalletConnect's RPC behind it as the
 * fallback (metered against the project ID), first while the configured one
 * hangs. Each request's outcome goes to rpcStatus.ts, for the RPC health state
 * object.
 */
export function readTransport(): Transport {
	const primary = http(CHAIN_CONFIG.rpcUrl, { timeout: NETWORK_TIMEOUT_MS });
	if (!hasWalletConnectReadFallback()) return reportingOutcomes(primary);
	const url = new URL('/v1/', WALLETCONNECT_RPC_ORIGIN);
	url.searchParams.set('chainId', `eip155:${CHAIN_CONFIG.id}`);
	url.searchParams.set('projectId', WALLET_CONNECT_PROJECT_ID);
	return reportingOutcomes(
		readFallback(primary, http(url.toString(), { timeout: NETWORK_TIMEOUT_MS }))
	);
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

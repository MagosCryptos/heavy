import { type Chain } from 'viem';
import { CHAIN_CONFIG } from './env';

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

// Note: wagmiConfig is exported from appkit.ts (from the WagmiAdapter)
// This ensures we use the same config that AppKit uses for wallet connections

export { CHAIN_CONFIG };

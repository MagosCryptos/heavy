// What the About modal shows, and what "Copy build environment" copies.
// Every URL is cut to its origin: an RPC or subgraph URL carries its API
// key in the path or the query (Alchemy, Infura and The Graph's gateway all
// do), and the copy is made to be pasted into an issue.

import { PUBLIC_SUBGRAPH_URL } from '$app/env/public';
import {
	AIRDROP_VAULTS_URL,
	BRANCHES,
	CHAIN_CONFIG,
	KNOWN_DELEGATES_URL,
	KNOWN_INITIATIVES_URL,
	LIQUITY_GOVERNANCE_URL,
	LIQUITY_STATS_URL,
	PROTOCOL_CONTRACTS,
	SAFE_API_URL,
	SBOLD_ADDRESS,
	isLegacyCheckEnabled,
	isYboldEnabled
} from '#lib/web3/env.js';
import { ANY_HOST, readRpcOverride, readSubgraphOverride } from '#lib/web3/dataSourceOverride.js';
import type { Address, CollateralSymbol } from '#lib/types/index.js';

/** A setting's value: an origin or address, on/off, or null when not set */
export type ConfigValue = string | boolean | null;

export interface AboutEnvironment {
	version: string;
	appCommit: string | null;
	contractsCommit: string | null;
	chain: { id: number; name: string; explorer: string | null };
	dataSources: {
		rpc: string | null;
		subgraph: string | null;
		customRpc: boolean;
		customSubgraph: boolean;
	};
	config: Record<string, ConfigValue>;
	contracts: Record<string, Address>;
	branches: { symbol: CollateralSymbol; contracts: Record<string, Address> }[];
}

/** The origin of an http(s) URL, without its path, query or credentials; null for anything else. */
export function urlOrigin(url: string): string | null {
	try {
		const { protocol, origin } = new URL(url);
		return protocol === 'https:' || protocol === 'http:' ? origin : null;
	} catch {
		return null;
	}
}

/** Where the protocol's source is browsable at a commit */
export function contractsCommitUrl(commit: string): string {
	return `https://github.com/liquity/bold/tree/${commit}`;
}

export function aboutEnvironment(): AboutEnvironment {
	const rpcOverride = readRpcOverride();
	const subgraphOverride = readSubgraphOverride();
	return {
		version: __BUILD_INFO__.version,
		appCommit: __BUILD_INFO__.appCommit,
		contractsCommit: __BUILD_INFO__.contractsCommit,
		chain: {
			id: CHAIN_CONFIG.id,
			name: CHAIN_CONFIG.name,
			explorer: CHAIN_CONFIG.blockExplorer ? urlOrigin(CHAIN_CONFIG.blockExplorer.url) : null
		},
		dataSources: {
			rpc: urlOrigin(CHAIN_CONFIG.rpcUrl),
			subgraph: urlOrigin(subgraphOverride ?? PUBLIC_SUBGRAPH_URL),
			customRpc: rpcOverride !== null,
			customSubgraph: subgraphOverride !== null
		},
		config: {
			'Liquity stats API': urlOrigin(LIQUITY_STATS_URL),
			'Liquity governance API': urlOrigin(LIQUITY_GOVERNANCE_URL),
			'Known delegates': urlOrigin(KNOWN_DELEGATES_URL),
			'Known initiatives': urlOrigin(KNOWN_INITIATIVES_URL),
			'Safe Transaction Service': urlOrigin(SAFE_API_URL),
			'Airdrop vaults': urlOrigin(AIRDROP_VAULTS_URL),
			sBOLD: SBOLD_ADDRESS !== null,
			yBOLD: isYboldEnabled(),
			'Legacy check': isLegacyCheckEnabled(),
			'Data sources on any host': ANY_HOST
		},
		contracts: { ...PROTOCOL_CONTRACTS, ...(SBOLD_ADDRESS ? { SBOLD: SBOLD_ADDRESS } : {}) },
		branches: BRANCHES.map((branch) => ({
			symbol: branch.symbol,
			contracts: { ...branch.contracts }
		}))
	};
}

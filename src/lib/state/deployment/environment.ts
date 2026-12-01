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
	WALLETCONNECT_RPC_ORIGIN,
	hasWalletConnectReadFallback,
	isLegacyCheckEnabled,
	isYboldEnabled
} from '#lib/internals/web3/env.js';
import {
	ANY_HOST,
	readRpcOverride,
	readSubgraphOverride
} from '#lib/internals/web3/dataSourceOverride.js';
import type { Address, CollateralSymbol } from '#lib/types/index.js';

/** A setting's value: an origin or address, on/off, or null when not set */
export type ConfigValue = string | boolean | null;

interface AboutEnvironment {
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
	/** The services that are sent a wallet address, by origin, and what for */
	addressRecipients: { name: string; origin: string; what: string }[];
	config: Record<string, ConfigValue>;
	contracts: Record<string, Address>;
	branches: { symbol: CollateralSymbol; contracts: Record<string, Address> }[];
}

/** The origin of an http(s) URL, without its path, query or credentials; null for anything else. */
function urlOrigin(url: string): string | null {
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

/**
 * Where a wallet address goes: the RPC and subgraph in every read, the
 * governance API in a URL path (/allocation/user/<address>.json, on the vote,
 * unstake and bribes pages), and WalletConnect's RPC when it takes over the
 * reads. The Safe service is asked for a transaction by hash, not an address.
 */
function addressRecipients(rpc: string | null, subgraph: string | null) {
	const recipients: AboutEnvironment['addressRecipients'] = [];
	if (rpc) {
		recipients.push({
			name: 'RPC',
			origin: rpc,
			what: 'every read: your balances, positions and the checks before a transaction'
		});
	}
	if (subgraph) {
		recipients.push({
			name: 'Subgraph',
			origin: subgraph,
			what: 'looks up your loans, deposits, delegations and votes by address'
		});
	}
	const governanceApi = urlOrigin(LIQUITY_GOVERNANCE_URL);
	if (governanceApi) {
		recipients.push({
			name: 'Liquity governance API',
			origin: governanceApi,
			what: 'your address is in the request URL on the vote, unstake and bribes pages; the subgraph answers if it fails'
		});
	}
	if (hasWalletConnectReadFallback()) {
		recipients.push({
			name: 'WalletConnect RPC',
			origin: WALLETCONNECT_RPC_ORIGIN,
			what: 'the same reads, only while the RPC above fails'
		});
	}
	return recipients;
}

export function aboutEnvironment(): AboutEnvironment {
	const rpcOverride = readRpcOverride();
	const subgraphOverride = readSubgraphOverride();
	const rpc = urlOrigin(CHAIN_CONFIG.rpcUrl);
	const subgraph = urlOrigin(subgraphOverride ?? PUBLIC_SUBGRAPH_URL);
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
			rpc,
			subgraph,
			customRpc: rpcOverride !== null,
			customSubgraph: subgraphOverride !== null
		},
		addressRecipients: addressRecipients(rpc, subgraph),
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

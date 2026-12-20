import { isAddress, isAddressEqual } from 'viem';
import { SBOLD_VAULTS } from '../../../config/sbold.js';
import type {
	Address,
	Branch,
	BranchId,
	ChainConfig,
	CollateralSymbol,
	ProtocolContracts
} from '#lib/types/index.js';

import {
	PUBLIC_LIQUITY_STATS_URL,
	PUBLIC_SAFE_API_URL,
	PUBLIC_CONTRACT_SBOLD,
	PUBLIC_YBOLD_ENABLED,
	PUBLIC_YBOLD_URL,
	PUBLIC_AIRDROP_VAULTS_URL,
	PUBLIC_LEGACY_CHECK,
	PUBLIC_CHAIN_ID,
	PUBLIC_CHAIN_NAME,
	PUBLIC_CHAIN_RPC_URL,
	PUBLIC_CHAIN_WS_URL,
	PUBLIC_CHAIN_BLOCK_EXPLORER,
	PUBLIC_CHAIN_CURRENCY,
	PUBLIC_WALLET_CONNECT_PROJECT_ID,
	PUBLIC_KNOWN_DELEGATES_URL,
	PUBLIC_KNOWN_INITIATIVES_URL,
	PUBLIC_LIQUITY_GOVERNANCE_URL,
	PUBLIC_CONTRACT_BOLD_TOKEN,
	PUBLIC_CONTRACT_COLLATERAL_REGISTRY,
	PUBLIC_CONTRACT_EXCHANGE_HELPERS_V2,
	PUBLIC_CONTRACT_GOVERNANCE,
	PUBLIC_CONTRACT_HINT_HELPERS,
	PUBLIC_CONTRACT_LQTY_STAKING,
	PUBLIC_CONTRACT_LQTY_TOKEN,
	PUBLIC_CONTRACT_MULTI_TROVE_GETTER,
	PUBLIC_CONTRACT_REDEMPTION_HELPER,
	PUBLIC_CONTRACT_WETH,
	PUBLIC_COLL_0_TOKEN_ID,
	PUBLIC_COLL_1_TOKEN_ID,
	PUBLIC_COLL_2_TOKEN_ID,
	PUBLIC_COLL_0_CONTRACT_ACTIVE_POOL,
	PUBLIC_COLL_0_CONTRACT_BORROWER_OPERATIONS,
	PUBLIC_COLL_0_CONTRACT_COLL_SURPLUS_POOL,
	PUBLIC_COLL_0_CONTRACT_COLL_TOKEN,
	PUBLIC_COLL_0_CONTRACT_DEFAULT_POOL,
	PUBLIC_COLL_0_CONTRACT_LEVERAGE_ZAPPER,
	PUBLIC_COLL_0_CONTRACT_PRICE_FEED,
	PUBLIC_COLL_0_CONTRACT_SORTED_TROVES,
	PUBLIC_COLL_0_CONTRACT_STABILITY_POOL,
	PUBLIC_COLL_0_CONTRACT_TROVE_MANAGER,
	PUBLIC_COLL_0_CONTRACT_TROVE_NFT,
	PUBLIC_COLL_1_CONTRACT_ACTIVE_POOL,
	PUBLIC_COLL_1_CONTRACT_BORROWER_OPERATIONS,
	PUBLIC_COLL_1_CONTRACT_COLL_SURPLUS_POOL,
	PUBLIC_COLL_1_CONTRACT_COLL_TOKEN,
	PUBLIC_COLL_1_CONTRACT_DEFAULT_POOL,
	PUBLIC_COLL_1_CONTRACT_LEVERAGE_ZAPPER,
	PUBLIC_COLL_1_CONTRACT_PRICE_FEED,
	PUBLIC_COLL_1_CONTRACT_SORTED_TROVES,
	PUBLIC_COLL_1_CONTRACT_STABILITY_POOL,
	PUBLIC_COLL_1_CONTRACT_TROVE_MANAGER,
	PUBLIC_COLL_1_CONTRACT_TROVE_NFT,
	PUBLIC_COLL_2_CONTRACT_ACTIVE_POOL,
	PUBLIC_COLL_2_CONTRACT_BORROWER_OPERATIONS,
	PUBLIC_COLL_2_CONTRACT_COLL_SURPLUS_POOL,
	PUBLIC_COLL_2_CONTRACT_COLL_TOKEN,
	PUBLIC_COLL_2_CONTRACT_DEFAULT_POOL,
	PUBLIC_COLL_2_CONTRACT_LEVERAGE_ZAPPER,
	PUBLIC_COLL_2_CONTRACT_PRICE_FEED,
	PUBLIC_COLL_2_CONTRACT_SORTED_TROVES,
	PUBLIC_COLL_2_CONTRACT_STABILITY_POOL,
	PUBLIC_COLL_2_CONTRACT_TROVE_MANAGER,
	PUBLIC_COLL_2_CONTRACT_TROVE_NFT
} from '$app/env/public';
import { readRpcOverride } from './dataSourceOverride.js';

// The build's RPC, which a user's own (Data sources modal) replaces
export const DEFAULT_RPC_URL = PUBLIC_CHAIN_RPC_URL || 'https://ethereum-rpc.publicnode.com';

// The RPC's WebSocket, for the chain head the footer shows; empty when the
// build has none. A user's own RPC (Data sources) doesn't replace it.
export const CHAIN_WS_URL = PUBLIC_CHAIN_WS_URL;

// Chain configuration
export const CHAIN_CONFIG: ChainConfig = {
	id: parseInt(PUBLIC_CHAIN_ID || '1', 10),
	name: PUBLIC_CHAIN_NAME || 'Ethereum',
	rpcUrl: readRpcOverride() ?? DEFAULT_RPC_URL,
	blockExplorer: parseBlockExplorer(PUBLIC_CHAIN_BLOCK_EXPLORER || ''),
	currency: parseCurrency(PUBLIC_CHAIN_CURRENCY || 'Ether|ETH|18')
};

export const WALLET_CONNECT_PROJECT_ID = PUBLIC_WALLET_CONNECT_PROJECT_ID || '';

// Reads fall back to WalletConnect's RPC (config.ts readTransport) on the
// chains it serves, of the ones this app is deployed to
export const WALLETCONNECT_RPC_ORIGIN = 'https://rpc.walletconnect.org';
const WALLETCONNECT_RPC_CHAINS = [1, 11155111];

/** Whether reads fall back to WalletConnect's RPC when the configured one fails */
export function hasWalletConnectReadFallback(): boolean {
	return !!WALLET_CONNECT_PROJECT_ID && WALLETCONNECT_RPC_CHAINS.includes(CHAIN_CONFIG.id);
}
export const KNOWN_DELEGATES_URL = PUBLIC_KNOWN_DELEGATES_URL || '';
export const KNOWN_INITIATIVES_URL = PUBLIC_KNOWN_INITIATIVES_URL || '';
export const LIQUITY_GOVERNANCE_URL = PUBLIC_LIQUITY_GOVERNANCE_URL || '';
// Use dynamic env for stats URL since it's optional and may not be in all deployments
export const LIQUITY_STATS_URL = PUBLIC_LIQUITY_STATS_URL || '';

// Safe (Gnosis Safe) Transaction Service base URL (optional; chain-specific).
// When unset, a Safe's transactions are refused: nothing could follow its
// proposals to the transactions that execute them (see safe.ts).
export const SAFE_API_URL = PUBLIC_SAFE_API_URL || '';

// SBOLD/YBOLD external vault configuration (optional). The sBOLD address
// can be edited in _app/env.js after the build, past the build-time address
// check, so a value that isn't an address, or on a chain config/sbold.ts pins
// it for, isn't the pinned one, leaves sBOLD off.
export const SBOLD_ADDRESS = parseSboldAddress(PUBLIC_CONTRACT_SBOLD);

function parseSboldAddress(value: string): Address | null {
	if (!value) return null;
	if (!isAddress(value, { strict: false })) {
		console.error(`PUBLIC_CONTRACT_SBOLD is not an address ("${value}"); sBOLD is off`);
		return null;
	}
	const pinned = SBOLD_VAULTS[CHAIN_CONFIG.id];
	if (pinned && !isAddressEqual(value as Address, pinned)) {
		console.error(
			`PUBLIC_CONTRACT_SBOLD (${value}) is not K3 Capital's sBOLD (${pinned}); sBOLD is off`
		);
		return null;
	}
	return value as Address;
}

const YBOLD_ENABLED = PUBLIC_YBOLD_ENABLED === 'true';
export const YBOLD_URL =
	PUBLIC_YBOLD_URL || 'https://yearn.fi/v3/1/0x9F4330700a36B29952869fac9b33f45EEdd8A3d8';

// Partner vaults with airdrop rewards, listed under the dashboard's earn
// table (optional; empty leaves them off). See earn/airdropVaults.ts.
export const AIRDROP_VAULTS_URL = PUBLIC_AIRDROP_VAULTS_URL || '';

// Whether to look for the account's positions on Liquity V2-Legacy (on by
// default, as upstream; 'false' turns it off). Mainnet only: the legacy
// contracts in src/config/legacy.ts are mainnet's.
const LEGACY_CHECK = PUBLIC_LEGACY_CHECK !== 'false';

// Check if SBOLD is enabled (address is configured)
export function isSboldEnabled(): boolean {
	return SBOLD_ADDRESS !== null;
}

// Check for V2-Legacy positions
export function isLegacyCheckEnabled(): boolean {
	return LEGACY_CHECK && CHAIN_CONFIG.id === 1;
}

// Check if YBOLD is enabled
export function isYboldEnabled(): boolean {
	return YBOLD_ENABLED;
}

// Protocol-level contracts
export const PROTOCOL_CONTRACTS: ProtocolContracts = {
	BOLD_TOKEN: PUBLIC_CONTRACT_BOLD_TOKEN as Address,
	COLLATERAL_REGISTRY: PUBLIC_CONTRACT_COLLATERAL_REGISTRY as Address,
	EXCHANGE_HELPERS_V2: PUBLIC_CONTRACT_EXCHANGE_HELPERS_V2 as Address,
	GOVERNANCE: PUBLIC_CONTRACT_GOVERNANCE as Address,
	HINT_HELPERS: PUBLIC_CONTRACT_HINT_HELPERS as Address,
	LQTY_STAKING: PUBLIC_CONTRACT_LQTY_STAKING as Address,
	LQTY_TOKEN: PUBLIC_CONTRACT_LQTY_TOKEN as Address,
	MULTI_TROVE_GETTER: PUBLIC_CONTRACT_MULTI_TROVE_GETTER as Address,
	REDEMPTION_HELPER: PUBLIC_CONTRACT_REDEMPTION_HELPER as Address,
	WETH: PUBLIC_CONTRACT_WETH as Address
};

// Collateral token IDs
const COLL_TOKEN_IDS: [CollateralSymbol, CollateralSymbol, CollateralSymbol] = [
	(PUBLIC_COLL_0_TOKEN_ID || 'ETH') as CollateralSymbol,
	(PUBLIC_COLL_1_TOKEN_ID || 'WSTETH') as CollateralSymbol,
	(PUBLIC_COLL_2_TOKEN_ID || 'RETH') as CollateralSymbol
];

// Branch contracts (3 collateral types: ETH, WSTETH, RETH)
export const BRANCHES: Branch[] = [
	{
		id: 0,
		symbol: COLL_TOKEN_IDS[0],
		name: 'Wrapped ETH',
		contracts: {
			ACTIVE_POOL: PUBLIC_COLL_0_CONTRACT_ACTIVE_POOL as Address,
			BORROWER_OPERATIONS: PUBLIC_COLL_0_CONTRACT_BORROWER_OPERATIONS as Address,
			COLL_SURPLUS_POOL: PUBLIC_COLL_0_CONTRACT_COLL_SURPLUS_POOL as Address,
			COLL_TOKEN: PUBLIC_COLL_0_CONTRACT_COLL_TOKEN as Address,
			DEFAULT_POOL: PUBLIC_COLL_0_CONTRACT_DEFAULT_POOL as Address,
			LEVERAGE_ZAPPER: PUBLIC_COLL_0_CONTRACT_LEVERAGE_ZAPPER as Address,
			PRICE_FEED: PUBLIC_COLL_0_CONTRACT_PRICE_FEED as Address,
			SORTED_TROVES: PUBLIC_COLL_0_CONTRACT_SORTED_TROVES as Address,
			STABILITY_POOL: PUBLIC_COLL_0_CONTRACT_STABILITY_POOL as Address,
			TROVE_MANAGER: PUBLIC_COLL_0_CONTRACT_TROVE_MANAGER as Address,
			TROVE_NFT: PUBLIC_COLL_0_CONTRACT_TROVE_NFT as Address
		}
	},
	{
		id: 1,
		symbol: COLL_TOKEN_IDS[1],
		name: 'Wrapped stETH',
		contracts: {
			ACTIVE_POOL: PUBLIC_COLL_1_CONTRACT_ACTIVE_POOL as Address,
			BORROWER_OPERATIONS: PUBLIC_COLL_1_CONTRACT_BORROWER_OPERATIONS as Address,
			COLL_SURPLUS_POOL: PUBLIC_COLL_1_CONTRACT_COLL_SURPLUS_POOL as Address,
			COLL_TOKEN: PUBLIC_COLL_1_CONTRACT_COLL_TOKEN as Address,
			DEFAULT_POOL: PUBLIC_COLL_1_CONTRACT_DEFAULT_POOL as Address,
			LEVERAGE_ZAPPER: PUBLIC_COLL_1_CONTRACT_LEVERAGE_ZAPPER as Address,
			PRICE_FEED: PUBLIC_COLL_1_CONTRACT_PRICE_FEED as Address,
			SORTED_TROVES: PUBLIC_COLL_1_CONTRACT_SORTED_TROVES as Address,
			STABILITY_POOL: PUBLIC_COLL_1_CONTRACT_STABILITY_POOL as Address,
			TROVE_MANAGER: PUBLIC_COLL_1_CONTRACT_TROVE_MANAGER as Address,
			TROVE_NFT: PUBLIC_COLL_1_CONTRACT_TROVE_NFT as Address
		}
	},
	{
		id: 2,
		symbol: COLL_TOKEN_IDS[2],
		name: 'Rocket Pool ETH',
		contracts: {
			ACTIVE_POOL: PUBLIC_COLL_2_CONTRACT_ACTIVE_POOL as Address,
			BORROWER_OPERATIONS: PUBLIC_COLL_2_CONTRACT_BORROWER_OPERATIONS as Address,
			COLL_SURPLUS_POOL: PUBLIC_COLL_2_CONTRACT_COLL_SURPLUS_POOL as Address,
			COLL_TOKEN: PUBLIC_COLL_2_CONTRACT_COLL_TOKEN as Address,
			DEFAULT_POOL: PUBLIC_COLL_2_CONTRACT_DEFAULT_POOL as Address,
			LEVERAGE_ZAPPER: PUBLIC_COLL_2_CONTRACT_LEVERAGE_ZAPPER as Address,
			PRICE_FEED: PUBLIC_COLL_2_CONTRACT_PRICE_FEED as Address,
			SORTED_TROVES: PUBLIC_COLL_2_CONTRACT_SORTED_TROVES as Address,
			STABILITY_POOL: PUBLIC_COLL_2_CONTRACT_STABILITY_POOL as Address,
			TROVE_MANAGER: PUBLIC_COLL_2_CONTRACT_TROVE_MANAGER as Address,
			TROVE_NFT: PUBLIC_COLL_2_CONTRACT_TROVE_NFT as Address
		}
	}
];

// Helper to get a branch by ID
export function getBranch(branchId: BranchId): Branch {
	const branch = BRANCHES[branchId];

	if (!branch) {
		throw new Error(`Invalid branch: ${branchId}`);
	}
	return branch;
}

/** The branch with this id, for a number from outside (the subgraph's collateral index, a URL): null when the deployment has none */
export function toBranchId(value: number): BranchId | null {
	return BRANCHES.find((b) => b.id === value)?.id ?? null;
}

/** The branch with this symbol (any case, as in a URL), if there is one */
export function findBranch(symbol: string): Branch | undefined {
	const wanted = symbol.toUpperCase();
	return BRANCHES.find((b) => b.symbol === wanted);
}

/**
 * Whether the branch's collateral is WETH. Its loans take and return native
 * ETH through the WETH zapper, its collateral balance is the account's ETH,
 * and BorrowerOperations pays it out as WETH. The one place that decides
 * it: by the collateral token, not by a branch id or symbol.
 */
export function isWethBranch(branchId: BranchId): boolean {
	return (
		getBranch(branchId).contracts.COLL_TOKEN.toLowerCase() === PROTOCOL_CONTRACTS.WETH.toLowerCase()
	);
}

/**
 * The token a branch pays its collateral out as where nothing unwraps it: a
 * stability pool's gains, a liquidated loan's surplus. The ETH branch holds
 * WETH, an ERC-20 token, and pays that, not ether.
 */
export function payoutSymbol(branchId: BranchId): string {
	return isWethBranch(branchId) ? 'WETH' : getBranch(branchId).symbol;
}

// Parse block explorer string: "Name|URL"
function parseBlockExplorer(value: string): { name: string; url: string } | undefined {
	if (!value) return undefined;
	const [name, url] = value.split('|');
	return name && url ? { name, url } : undefined;
}

// Parse currency string: "Name|Symbol|Decimals"
function parseCurrency(value: string): { name: string; symbol: string; decimals: number } {
	const [name, symbol, decimals] = value.split('|');
	return {
		name: name ?? 'Ether',
		symbol: symbol ?? 'ETH',
		decimals: parseInt(decimals ?? '18', 10)
	};
}

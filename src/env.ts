import { defineEnvVars } from '@sveltejs/kit/env';

// Variables marked `static` are inlined at build time. The rest are read at
// runtime because they are optional per deployment; an unset one
// becomes the empty string, which every reader in src/lib/internals/web3/env.ts already
// treats as "not configured" (`||` fallbacks, `=== 'true'`).
export const variables = defineEnvVars({
	PUBLIC_LIQUITY_STATS_URL: { public: true, schema: (input) => input ?? '' },
	PUBLIC_SAFE_API_URL: { public: true, schema: (input) => input ?? '' },
	PUBLIC_CONTRACT_SBOLD: { public: true, schema: (input) => input ?? '' },
	PUBLIC_YBOLD_ENABLED: { public: true, schema: (input) => input ?? '' },
	PUBLIC_YBOLD_URL: { public: true, schema: (input) => input ?? '' },
	PUBLIC_AIRDROP_VAULTS_URL: { public: true, schema: (input) => input ?? '' },
	PUBLIC_LEGACY_CHECK: { public: true, schema: (input) => input ?? '' },
	PUBLIC_CHAIN_ID: { public: true, static: true },
	PUBLIC_CHAIN_NAME: { public: true, static: true },
	PUBLIC_CHAIN_RPC_URL: { public: true, static: true },
	// The same RPC's WebSocket, which pushes each new block, at which the reads
	// are made (state/chainHead). Optional: unset, no subscription is made, no
	// block number is shown, and the RPC is asked for its head once a block
	PUBLIC_CHAIN_WS_URL: {
		public: true,
		static: true,
		schema: (input) => {
			if (!input) return '';
			if (!/^wss?:\/\//.test(input)) throw new Error('must be a wss:// (or ws://) URL');
			return input;
		}
	},
	PUBLIC_CHAIN_BLOCK_EXPLORER: { public: true, static: true },
	PUBLIC_CHAIN_CURRENCY: { public: true, static: true },
	PUBLIC_WALLET_CONNECT_PROJECT_ID: { public: true, static: true },
	PUBLIC_KNOWN_DELEGATES_URL: { public: true, static: true },
	PUBLIC_KNOWN_INITIATIVES_URL: { public: true, static: true },
	PUBLIC_LIQUITY_GOVERNANCE_URL: { public: true, static: true },
	PUBLIC_CONTRACT_BOLD_TOKEN: { public: true, static: true },
	PUBLIC_CONTRACT_COLLATERAL_REGISTRY: { public: true, static: true },
	PUBLIC_CONTRACT_EXCHANGE_HELPERS_V2: { public: true, static: true },
	PUBLIC_CONTRACT_GOVERNANCE: { public: true, static: true },
	PUBLIC_CONTRACT_HINT_HELPERS: { public: true, static: true },
	PUBLIC_CONTRACT_LQTY_STAKING: { public: true, static: true },
	PUBLIC_CONTRACT_LQTY_TOKEN: { public: true, static: true },
	PUBLIC_CONTRACT_MULTI_TROVE_GETTER: { public: true, static: true },
	PUBLIC_CONTRACT_REDEMPTION_HELPER: { public: true, static: true },
	PUBLIC_CONTRACT_WETH: { public: true, static: true },
	PUBLIC_COLL_0_TOKEN_ID: { public: true, static: true },
	PUBLIC_COLL_1_TOKEN_ID: { public: true, static: true },
	PUBLIC_COLL_2_TOKEN_ID: { public: true, static: true },
	PUBLIC_COLL_0_CONTRACT_ACTIVE_POOL: { public: true, static: true },
	PUBLIC_COLL_0_CONTRACT_BORROWER_OPERATIONS: { public: true, static: true },
	PUBLIC_COLL_0_CONTRACT_COLL_SURPLUS_POOL: { public: true, static: true },
	PUBLIC_COLL_0_CONTRACT_COLL_TOKEN: { public: true, static: true },
	PUBLIC_COLL_0_CONTRACT_DEFAULT_POOL: { public: true, static: true },
	PUBLIC_COLL_0_CONTRACT_LEVERAGE_ZAPPER: { public: true, static: true },
	PUBLIC_COLL_0_CONTRACT_PRICE_FEED: { public: true, static: true },
	PUBLIC_COLL_0_CONTRACT_SORTED_TROVES: { public: true, static: true },
	PUBLIC_COLL_0_CONTRACT_STABILITY_POOL: { public: true, static: true },
	PUBLIC_COLL_0_CONTRACT_TROVE_MANAGER: { public: true, static: true },
	PUBLIC_COLL_0_CONTRACT_TROVE_NFT: { public: true, static: true },
	PUBLIC_COLL_1_CONTRACT_ACTIVE_POOL: { public: true, static: true },
	PUBLIC_COLL_1_CONTRACT_BORROWER_OPERATIONS: { public: true, static: true },
	PUBLIC_COLL_1_CONTRACT_COLL_SURPLUS_POOL: { public: true, static: true },
	PUBLIC_COLL_1_CONTRACT_COLL_TOKEN: { public: true, static: true },
	PUBLIC_COLL_1_CONTRACT_DEFAULT_POOL: { public: true, static: true },
	PUBLIC_COLL_1_CONTRACT_LEVERAGE_ZAPPER: { public: true, static: true },
	PUBLIC_COLL_1_CONTRACT_PRICE_FEED: { public: true, static: true },
	PUBLIC_COLL_1_CONTRACT_SORTED_TROVES: { public: true, static: true },
	PUBLIC_COLL_1_CONTRACT_STABILITY_POOL: { public: true, static: true },
	PUBLIC_COLL_1_CONTRACT_TROVE_MANAGER: { public: true, static: true },
	PUBLIC_COLL_1_CONTRACT_TROVE_NFT: { public: true, static: true },
	PUBLIC_COLL_2_CONTRACT_ACTIVE_POOL: { public: true, static: true },
	PUBLIC_COLL_2_CONTRACT_BORROWER_OPERATIONS: { public: true, static: true },
	PUBLIC_COLL_2_CONTRACT_COLL_SURPLUS_POOL: { public: true, static: true },
	PUBLIC_COLL_2_CONTRACT_COLL_TOKEN: { public: true, static: true },
	PUBLIC_COLL_2_CONTRACT_DEFAULT_POOL: { public: true, static: true },
	PUBLIC_COLL_2_CONTRACT_LEVERAGE_ZAPPER: { public: true, static: true },
	PUBLIC_COLL_2_CONTRACT_PRICE_FEED: { public: true, static: true },
	PUBLIC_COLL_2_CONTRACT_SORTED_TROVES: { public: true, static: true },
	PUBLIC_COLL_2_CONTRACT_STABILITY_POOL: { public: true, static: true },
	PUBLIC_COLL_2_CONTRACT_TROVE_MANAGER: { public: true, static: true },
	PUBLIC_COLL_2_CONTRACT_TROVE_NFT: { public: true, static: true },
	PUBLIC_SUBGRAPH_URL: { public: true, static: true },
	// 'true' lets the Data sources modal take an RPC or subgraph on any https
	// host, and adds https: to the CSP's connect-src (see src/config/csp.ts)
	PUBLIC_DATA_SOURCES_ANY_HOST: { public: true, static: true, schema: (input) => input ?? '' }
});

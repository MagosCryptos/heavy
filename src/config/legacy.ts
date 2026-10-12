// Liquity V1 contracts still holding users' LQTY on mainnet, as upstream
// has them (submodules/bold/frontend/app/.env CONTRACT_V1_STABILITY_POOL).
// V1's LQTYStaking is the protocol's LqtyStaking (PUBLIC_CONTRACT_LQTY_STAKING).
// tests/unit/config/legacy.test.ts pins them against the submodule.

/** Liquity V1's Stability Pool, which still owes LQTY to old depositors */
export const V1_STABILITY_POOL = '0x66017D22b0f8556afDd19FC67041899Eb65a21bb' as const;

/**
 * Liquity V2-Legacy: the first V2 deployment, with its own BOLD, registry,
 * governance and branches (upstream constants.ts DEFAULT_LEGACY_CHECKS).
 * Positions there can only be wound down: troves closed, deposits
 * withdrawn, LQTY unstaked. Each branch's BorrowerOperations and TroveNFT
 * are read from its TroveManager.
 */
export const LEGACY = {
	BOLD_TOKEN: '0xb01dd87b29d187f3e3a4bf6cdaebfb97f3d9ab98',
	COLLATERAL_REGISTRY: '0xd99de73b95236f69a559117ecd6f519af780f3f7',
	GOVERNANCE: '0x636deb767cd7d0f15ca4ab8ea9a9b26e98b426ac',
	BRANCHES: [
		{
			symbol: 'ETH',
			name: 'ETH',
			COLL_TOKEN: '0xc02aaa39b223fe8d0a0e5c4f27ead9083c756cc2',
			LEVERAGE_ZAPPER: '0x978d7188ae01881d254ad7e94874653b0c268004',
			STABILITY_POOL: '0xf69eb8c0d95d4094c16686769460f678727393cf',
			TROVE_MANAGER: '0x81d78814df42da2cab0e8870c477bc3ed861de66',
			// Both legacy ETH troves name this zapper as their remove manager
			// and receiver, so upstream's close (through LEVERAGE_ZAPPER) reverts
			// for them with NotOwnerNorRemoveManager
			OTHER_ZAPPERS: ['0xd929c1927988625f834b9a39b562018cf6daeda5']
		},
		{
			symbol: 'WSTETH',
			name: 'wstETH',
			COLL_TOKEN: '0x7f39c581f595b53c5cb19bd0b3f8da6c935e2ca0',
			LEVERAGE_ZAPPER: '0xc3d864adc2a9b49d52e640b697241408d896179f',
			STABILITY_POOL: '0xcf46dab575c364a8b91bda147720ff4361f4627f',
			TROVE_MANAGER: '0xb47ef60132deabc89580fd40e49c062d93070046',
			OTHER_ZAPPERS: []
		},
		{
			symbol: 'RETH',
			name: 'rETH',
			COLL_TOKEN: '0xae78736cd615f374d3085123a210448e74fc6393',
			LEVERAGE_ZAPPER: '0x7d5f19a1e48479a95c4eb40fd1a534585026e7e5',
			STABILITY_POOL: '0xc4463b26be1a6064000558a84ef9b6a58abe4f7a',
			TROVE_MANAGER: '0xde026433882a9dded65cac4fff8402fafff40fca',
			OTHER_ZAPPERS: []
		}
	],
	/** The initiatives a legacy vote can be on (upstream initiatives-snapshot-1.json) */
	INITIATIVES: [
		'0x4347d2d28a3428ddf1b7cfc7f097b2128a1a0059',
		'0xa76434d58ccc9b8277180a691148a598fd073035',
		'0xdc6f869d2d34e4aee3e89a51f2af6d54f0f7f690'
	]
} as const satisfies {
	BOLD_TOKEN: `0x${string}`;
	COLLATERAL_REGISTRY: `0x${string}`;
	GOVERNANCE: `0x${string}`;
	BRANCHES: readonly {
		symbol: string;
		name: string;
		COLL_TOKEN: `0x${string}`;
		LEVERAGE_ZAPPER: `0x${string}`;
		STABILITY_POOL: `0x${string}`;
		TROVE_MANAGER: `0x${string}`;
		/** Zappers a trove may name as remove manager besides LEVERAGE_ZAPPER */
		OTHER_ZAPPERS: readonly `0x${string}`[];
	}[];
	INITIATIVES: readonly `0x${string}`[];
};

export type LegacyBranchId = 0 | 1 | 2;

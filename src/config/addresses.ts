// Build-time check that the contract addresses in .env are the protocol's
// own: every PUBLIC_CONTRACT_* and PUBLIC_COLL_* is compared with the
// deployment file the protocol publishes,
// submodules/bold/contracts/addresses/<chainId>.json. A typo or a tampered
// .env would otherwise compile a wrong address into the app, where users sign
// transactions to it. vite.config.ts runs this as a plugin, so a mismatch
// stops the build and the dev server.

import { existsSync, readFileSync } from 'fs';
import { resolve } from 'path';
import { isAddress, isAddressEqual } from 'viem';
import type { Plugin } from 'vite';
import { SBOLD_VAULTS } from './sbold.ts';

type Env = Record<string, string | undefined>;

interface Branch {
	collSymbol: string;
	[key: string]: string;
}

export interface Deployment {
	branches: Branch[];
	governance?: Record<string, unknown>;
	[key: string]: unknown;
}

/** Protocol-level env vars, by where the deployment file has them */
export const PROTOCOL_VARS: Record<string, (d: Deployment) => unknown> = {
	PUBLIC_CONTRACT_BOLD_TOKEN: (d) => d.boldToken,
	PUBLIC_CONTRACT_COLLATERAL_REGISTRY: (d) => d.collateralRegistry,
	PUBLIC_CONTRACT_EXCHANGE_HELPERS_V2: (d) => d.exchangeHelpersV2,
	PUBLIC_CONTRACT_HINT_HELPERS: (d) => d.hintHelpers,
	PUBLIC_CONTRACT_MULTI_TROVE_GETTER: (d) => d.multiTroveGetter,
	PUBLIC_CONTRACT_REDEMPTION_HELPER: (d) => d.redemptionHelper,
	PUBLIC_CONTRACT_GOVERNANCE: (d) => d.governance?.governance,
	PUBLIC_CONTRACT_LQTY_STAKING: (d) => d.governance?.stakingV1,
	PUBLIC_CONTRACT_LQTY_TOKEN: (d) => d.governance?.LQTYToken,
	// Branch 0's collateral is WETH
	PUBLIC_CONTRACT_WETH: (d) => d.branches[0]?.collToken
};

/** Per-branch env vars: PUBLIC_COLL_<i>_CONTRACT_<NAME>, by deployment key */
export const BRANCH_KEYS: Record<string, string> = {
	ACTIVE_POOL: 'activePool',
	BORROWER_OPERATIONS: 'borrowerOperations',
	COLL_SURPLUS_POOL: 'collSurplusPool',
	COLL_TOKEN: 'collToken',
	DEFAULT_POOL: 'defaultPool',
	LEVERAGE_ZAPPER: 'leverageZapper',
	PRICE_FEED: 'priceFeed',
	SORTED_TROVES: 'sortedTroves',
	STABILITY_POOL: 'stabilityPool',
	TROVE_MANAGER: 'troveManager',
	TROVE_NFT: 'troveNFT'
};

/** The app's collateral ids (PUBLIC_COLL_<i>_TOKEN_ID, defaulted in web3/env.ts) */
const TOKEN_IDS: Record<string, string> = { WETH: 'ETH', wstETH: 'WSTETH', rETH: 'RETH' };
const DEFAULT_TOKEN_IDS = ['ETH', 'WSTETH', 'RETH'];

function compare(problems: string[], name: string, actual: string | undefined, expected: unknown) {
	if (typeof expected !== 'string' || !isAddress(expected, { strict: false })) {
		problems.push(`${name}: the deployment file has no address for it`);
	} else if (!actual) {
		problems.push(`${name}: not set (expected ${expected})`);
	} else if (!isAddress(actual, { strict: false })) {
		problems.push(`${name}: "${actual}" is not an address (expected ${expected})`);
	} else if (!isAddressEqual(actual, expected)) {
		problems.push(`${name}: ${actual} doesn't match the deployment's ${expected}`);
	}
}

/** Every way the env's contract addresses differ from the deployment; empty when they all match */
export function checkContractAddresses(env: Env, deployment: Deployment): string[] {
	const problems: string[] = [];

	for (const [name, expected] of Object.entries(PROTOCOL_VARS)) {
		compare(problems, name, env[name], expected(deployment));
	}

	DEFAULT_TOKEN_IDS.forEach((defaultId, i) => {
		const branch = deployment.branches[i];
		if (!branch) {
			problems.push(`branch ${i}: not in the deployment file`);
			return;
		}
		const tokenId = env[`PUBLIC_COLL_${i}_TOKEN_ID`] || defaultId;
		if (TOKEN_IDS[branch.collSymbol] !== tokenId) {
			problems.push(
				`PUBLIC_COLL_${i}_TOKEN_ID: ${tokenId}, but the deployment's branch ${i} is ${branch.collSymbol}`
			);
		}
		for (const [suffix, key] of Object.entries(BRANCH_KEYS)) {
			const name = `PUBLIC_COLL_${i}_CONTRACT_${suffix}`;
			compare(problems, name, env[name], branch[key]);
		}
	});

	// A contract var the check doesn't know would go unchecked, so it fails
	// until it is mapped above
	const known = new Set([
		...Object.keys(PROTOCOL_VARS),
		...DEFAULT_TOKEN_IDS.flatMap((_, i) =>
			Object.keys(BRANCH_KEYS).map((suffix) => `PUBLIC_COLL_${i}_CONTRACT_${suffix}`)
		),
		'PUBLIC_CONTRACT_SBOLD'
	]);
	for (const name of Object.keys(env)) {
		if (/^PUBLIC_(CONTRACT|COLL_\d+_CONTRACT)_/.test(name) && !known.has(name)) {
			problems.push(`${name}: not covered by the address check (src/config/addresses.ts)`);
		}
	}

	// sBOLD is a third-party vault, not in the deployment file: config/sbold.ts
	// pins it per chain. It can also be changed in _app/env.js after the
	// build, where web3/env.ts checks it again
	const sbold = env.PUBLIC_CONTRACT_SBOLD;
	const pinned = SBOLD_VAULTS[Number(env.PUBLIC_CHAIN_ID || '1')];
	if (sbold) {
		if (!isAddress(sbold, { strict: false })) {
			problems.push(`PUBLIC_CONTRACT_SBOLD: "${sbold}" is not an address`);
		} else if (pinned && !isAddressEqual(sbold, pinned)) {
			problems.push(`PUBLIC_CONTRACT_SBOLD: ${sbold} isn't K3 Capital's sBOLD (${pinned})`);
		}
	}

	return problems;
}

const ADDRESSES_DIR = 'submodules/bold/contracts/addresses';

/**
 * The deployment file for a chain, or null if the protocol publishes none.
 * Throws when the submodule isn't checked out, so a fresh clone can't skip
 * the check by accident.
 */
export function readDeployment(chainId: number, root = process.cwd()): Deployment | null {
	const dir = resolve(root, ADDRESSES_DIR);
	if (!existsSync(dir)) {
		throw new Error(
			`${ADDRESSES_DIR} is missing, so contract addresses can't be checked. Run: git submodule update --init submodules/bold`
		);
	}
	const file = resolve(dir, `${chainId}.json`);
	return existsSync(file) ? (JSON.parse(readFileSync(file, 'utf8')) as Deployment) : null;
}

export function contractAddressCheck(env: Env): Plugin {
	return {
		name: 'heavy:contract-address-check',
		buildStart() {
			const chainId = Number(env.PUBLIC_CHAIN_ID || '1');
			let deployment: Deployment | null;
			try {
				deployment = readDeployment(chainId);
			} catch (error) {
				this.error(error instanceof Error ? error.message : String(error));
			}
			if (!deployment) {
				// A local or test chain; nothing published to compare against
				this.warn(`No deployment file for chain ${chainId}; contract addresses not checked`);
				return;
			}
			const problems = checkContractAddresses(env, deployment);
			if (problems.length > 0) {
				this.error(
					`Contract addresses in .env don't match ${ADDRESSES_DIR}/${chainId}.json:\n` +
						problems.map((p) => `  - ${p}`).join('\n')
				);
			}
		}
	};
}

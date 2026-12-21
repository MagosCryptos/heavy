import { describe, it, expect } from 'vitest';
import { readFileSync } from 'fs';
import { LEGACY, V1_STABILITY_POOL } from '../../../src/config/legacy.ts';

/** Upstream's addresses, from the submodule, so a typo here can't send users elsewhere */
const UPSTREAM = 'submodules/bold/frontend/app';

describe('legacy addresses', () => {
	it("match upstream's V1 Stability Pool", () => {
		const env = readFileSync(`${UPSTREAM}/.env`, 'utf8');
		const upstream = env.match(
			/^NEXT_PUBLIC_CONTRACT_V1_STABILITY_POOL=(0x[0-9a-fA-F]{40})$/m
		)?.[1];
		expect(upstream).toBeDefined();
		expect(V1_STABILITY_POOL).toBe(upstream);
	});

	it("match upstream's V2-Legacy contracts on mainnet", () => {
		const constants = readFileSync(`${UPSTREAM}/src/constants.ts`, 'utf8');
		const mainnet = constants.slice(constants.indexOf('DEFAULT_LEGACY_CHECKS'));
		const block = mainnet.slice(mainnet.indexOf('[1, {'), mainnet.indexOf('// sepolia'));
		const field = (name: string, from = 0) => {
			const match = new RegExp(`${name}: "(0x[0-9a-f]{40})"`).exec(block.slice(from));
			return match?.[1];
		};
		expect(LEGACY.BOLD_TOKEN).toBe(field('BOLD_TOKEN'));
		expect(LEGACY.COLLATERAL_REGISTRY).toBe(field('COLLATERAL_REGISTRY'));
		expect(LEGACY.GOVERNANCE).toBe(field('GOVERNANCE'));

		const branches = block.split('symbol: ').slice(1);
		expect(branches.map((b) => b.slice(1, b.indexOf('"', 1)))).toEqual(['ETH', 'WSTETH', 'RETH']);
		branches.forEach((branch, i) => {
			const ours = LEGACY.BRANCHES[i]!;
			for (const key of [
				'COLL_TOKEN',
				'LEVERAGE_ZAPPER',
				'STABILITY_POOL',
				'TROVE_MANAGER'
			] as const) {
				expect(ours[key], `${ours.symbol} ${key}`).toBe(
					new RegExp(`${key}: "(0x[0-9a-f]{40})"`).exec(branch)?.[1]
				);
			}
		});
	});

	// constants.ts has neither, and a close is sent to one and an owner read from
	// the other. The deployment's own record names each, in the branches' order
	it("match upstream's record of the deployment, for the contracts its frontend doesn't name", () => {
		const { transactions } = JSON.parse(
			readFileSync(
				'submodules/bold/contracts/broadcast/DeployLiquity2.s.sol/1/run-1737625330.json',
				'utf8'
			)
		) as { transactions: { contractName: string | null; contractAddress: string }[] };
		const deployed = (name: string) =>
			transactions.filter((t) => t.contractName === name).map((t) => t.contractAddress);

		// The record of that deployment: the contracts the other test compares
		expect(LEGACY.BRANCHES.map((b) => b.STABILITY_POOL)).toEqual(deployed('StabilityPool'));
		expect(LEGACY.BRANCHES.map((b) => b.BORROWER_OPERATIONS)).toEqual(
			deployed('BorrowerOperations')
		);
		expect(LEGACY.BRANCHES.map((b) => b.TROVE_NFT)).toEqual(deployed('TroveNFT'));
		expect(LEGACY.BRANCHES.map((b) => b.OTHER_ZAPPERS)).toEqual([deployed('WETHZapper'), [], []]);
	});

	it("match upstream's legacy initiatives", () => {
		const snapshot = JSON.parse(
			readFileSync(`${UPSTREAM}/public/initiatives-snapshot-1.json`, 'utf8')
		);
		expect(LEGACY.INITIATIVES).toEqual(snapshot);
	});
});

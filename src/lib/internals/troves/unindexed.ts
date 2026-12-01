// Loans an account holds that the subgraph doesn't list yet. The subgraph is
// the index of which troves exist, but it runs behind the chain: a loan
// opened a minute ago is missing from its answer, and a stalled or reset
// indexer leaves out more. The chain says how many troves the account holds
// (the TroveNFT balance), so a list that is short of that is completed from
// the chain, the way the chain-only listing does it when the subgraph is down.

import { BRANCHES } from '#lib/internals/web3/env.js';
import { readContracts } from '#lib/web3state/index.js';
import { wagmiConfig, getBranchContract } from '#lib/internals/web3/index.js';
import type { Trove } from '#lib/internals/graphql/index.js';
import { isLiveTroveStatus } from '#lib/internals/protocol/rules.js';
import type { Address } from '#lib/types/index.js';
import { findOwnerTroves, type OwnerTrove, type OwnerTroves } from './chainIndex.js';
import { chainTargets, chainTrove, liveKey, readLive, troveIdHex, type LiveRead } from './live.js';

export interface Unindexed {
	/** The loans found on the chain that the subgraph lacks, in its shape */
	rows: Trove[];
	/** The live read each row started from */
	reads: LiveRead[];
	/** TroveNFTs the account holds that neither the subgraph nor the chain scans listed */
	missing: number;
}

const NONE: Unindexed = { rows: [], reads: [], missing: 0 };

/** The TroveNFTs `owner` holds on each branch, in BRANCHES order: one multicall */
async function readNftBalances(owner: Address): Promise<number[]> {
	const balances = await readContracts(wagmiConfig, {
		allowFailure: false,
		contracts: BRANCHES.map((branch) => ({
			...getBranchContract(branch.id, 'TroveNFT'),
			functionName: 'balanceOf' as const,
			args: [owner] as const
		}))
	});
	return balances.map(Number);
}

/**
 * The account's loans that `indexed` (the subgraph's answer for it) lacks:
 * the ones the chain scans find beyond it, and any added by hand (`manual`)
 * that it still lacks. The scans run only when the account holds more
 * TroveNFTs on some branch than the subgraph lists live troves, so a
 * consistent answer costs one multicall. Throws when the chain can't be read.
 */
export async function findUnindexed(
	owner: Address,
	indexed: Trove[],
	manual: OwnerTrove[] = []
): Promise<Unindexed> {
	const balances = await readNftBalances(owner);

	const indexedKeys = new Set(
		indexed
			.filter((t) => isLiveTroveStatus(t.status))
			.map((t) => liveKey(t.collateral.collIndex, t.troveId))
	);
	const countOn = (keys: Iterable<string>, branchId: number) =>
		[...keys].filter((key) => key.startsWith(`${branchId}:`)).length;

	const behind = BRANCHES.some((branch, i) => balances[i]! > countOn(indexedKeys, branch.id));
	const manualMissing = manual.filter(
		(t) => !indexedKeys.has(liveKey(t.branchId, troveIdHex(t.troveId)))
	);
	if (!behind && manualMissing.length === 0) return NONE;

	const owned: OwnerTroves = behind
		? await findOwnerTroves(owner)
		: { troves: [], missingByBranch: { 0: 0, 1: 0, 2: 0 } };
	const { targets } = chainTargets(owned, manual);
	const results = await readLive(
		targets.filter((t) => !indexedKeys.has(liveKey(t.branchId, t.troveId)))
	);
	const reads = results.flatMap((r) => (r.status === 'fulfilled' ? [r.value] : []));

	// Held, less listed (by the subgraph or just now): what nothing lists
	const listed = new Set([...indexedKeys, ...reads.map((r) => r.key)]);
	const missing = BRANCHES.reduce(
		(sum, branch, i) => sum + Math.max(0, balances[i]! - countOn(listed, branch.id)),
		0
	);

	return {
		rows: reads.map((read) => chainTrove(read, owner.toLowerCase())),
		reads,
		missing
	};
}

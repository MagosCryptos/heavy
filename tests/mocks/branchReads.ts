// What the state objects read of each branch in one multicall (troves/
// branchFigures.ts): its active troves (SortedTroves) and its entire debt
// (TroveManager), which the protocol stats show, and its collateral and CCR,
// which the safety-mode state object uses. A figure that is an Error is a read that
// failed; the two the stats don't show are 0n unless a test gives them. A read
// of anything else, TroveManager.getTroveIdsCount included (it counts zombie
// troves), throws. The state objects' tests give getBranchContract an address that
// starts with the branch id (`0x1TroveManager`), which tells the branches
// apart.

interface Call {
	address: string;
	functionName: string;
}

export interface BranchReads {
	counts: readonly (bigint | Error)[];
	debts: readonly (bigint | Error)[];
	colls?: readonly (bigint | Error)[];
	ccrs?: readonly (bigint | Error)[];
}

/** An implementation for the mocked `readContracts` that answers from `reads` */
export function branchReads({ counts, debts, colls = [], ccrs = [] }: BranchReads) {
	const figuresBy: Record<string, readonly (bigint | Error)[]> = {
		getSize: counts,
		getEntireBranchDebt: debts,
		getEntireBranchColl: colls,
		CCR: ccrs
	};
	return async (_config: unknown, { contracts }: { contracts: Call[] }) =>
		contracts.map((call) => {
			const branch = Number(call.address[2]);
			const figures = figuresBy[call.functionName];
			if (!figures) throw new Error(`unexpected read ${call.functionName}`);
			const figure = figures[branch] ?? 0n;
			return figure instanceof Error
				? { status: 'failure' as const, error: figure }
				: { status: 'success' as const, result: figure };
		});
}

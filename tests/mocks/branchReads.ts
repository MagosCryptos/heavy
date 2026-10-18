// What the stats store reads from each branch's TroveManager in one
// multicall: its trove count and its entire debt. A figure that is an Error
// is a read that failed. The stores' tests give getBranchContract an address
// that starts with the branch id (`0x1TroveManager`), which tells the
// branches apart.

interface Call {
	address: string;
	functionName: string;
}

export interface BranchReads {
	counts: readonly (bigint | Error)[];
	debts: readonly (bigint | Error)[];
}

/** An implementation for the mocked `readContracts` that answers from `reads` */
export function branchReads({ counts, debts }: BranchReads) {
	return async (_config: unknown, { contracts }: { contracts: Call[] }) =>
		contracts.map((call) => {
			const branch = Number(call.address[2]);
			const figures = call.functionName === 'getTroveIdsCount' ? counts : debts;
			if (call.functionName !== 'getTroveIdsCount' && call.functionName !== 'getEntireBranchDebt') {
				throw new Error(`unexpected read ${call.functionName}`);
			}
			const figure = figures[branch]!;
			return figure instanceof Error
				? { status: 'failure' as const, error: figure }
				: { status: 'success' as const, result: figure };
		});
}

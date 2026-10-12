// What a Stability Pool deposit or withdrawal leaves: the user's deposit
// and the pool's total, as StabilityPool.sol computes them.

export interface SpPositionAmounts {
	/** getCompoundedBoldDeposit */
	deposit: bigint;
	/** getDepositorYieldGain: BOLD yield not yet paid out */
	yieldGain: bigint;
}

export type SpChange =
	{ kind: 'deposit'; amount: bigint } | { kind: 'withdraw'; amount: bigint; claim: boolean };

/**
 * provideToSP(topUp, false), which is how Heavy deposits, keeps the yield
 * gain in the deposit: newDeposit = compounded + topUp + yield. withdrawFromSP
 * keeps it unless it claims, and withdraws at most the deposit. The pool
 * total moves by the same amounts (_updateTotalBoldDeposits).
 */
export function previewSpChange(
	position: SpPositionAmounts,
	poolTotal: bigint,
	change: SpChange
): { deposit: bigint; poolTotal: bigint } {
	if (change.kind === 'deposit') {
		const added = change.amount + position.yieldGain;
		return { deposit: position.deposit + added, poolTotal: poolTotal + added };
	}
	const withdrawn = change.amount < position.deposit ? change.amount : position.deposit;
	const kept = change.claim ? 0n : position.yieldGain;
	const total = poolTotal + kept - withdrawn;
	return {
		deposit: position.deposit - withdrawn + kept,
		poolTotal: total > 0n ? total : 0n
	};
}

/** The deposit's share of the pool, as a 1e18 fraction; null for an empty pool */
export function poolShare(deposit: bigint, poolTotal: bigint): bigint | null {
	return poolTotal > 0n ? (deposit * 10n ** 18n) / poolTotal : null;
}

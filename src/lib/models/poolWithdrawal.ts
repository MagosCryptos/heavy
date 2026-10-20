// What a withdrawal from a stability-pool deposit sends, as the earn form
// decides it.

/**
 * Whether a withdrawal must claim the collateral gains, and whether it is a
 * full exit.
 *
 * A full exit (withdraw == entire deposit) forces the claim: otherwise the
 * pending collateral gain is stashed and, with the deposit at 0, becomes
 * unclaimable via withdrawFromSP (it reverts _requireUserHasDeposit) — the user
 * would have to fall back to claimAllCollGains(). For partial withdraws the
 * user's checkbox choice is honored.
 */
export function withdrawalClaim(
	withdrawWei: bigint,
	depositWei: bigint,
	claimChecked: boolean
): { fullExit: boolean; claim: boolean } {
	const fullExit = withdrawWei > 0n && withdrawWei === depositWei;
	return { fullExit, claim: fullExit || claimChecked };
}

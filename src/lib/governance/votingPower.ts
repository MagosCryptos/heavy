// Voting power: what a stake counts for at an instant, and its share of all of it

// Precision of the voting-power share: shown to 4 decimals of a percent
const SHARE_SCALE = 10n ** 12n;

// Calculate voting power: votingPower(t) = lqty * t - offset
export function votingPower(
	stakedLQTY: bigint,
	offset: bigint,
	timestampInSeconds: bigint
): bigint {
	return stakedLQTY * timestampInSeconds - offset;
}

/**
 * A stake's share of all staked voting power at one instant, or null when
 * nothing is staked. The total is every staked LQTY, allocated or not, as
 * upstream has it.
 */
export function votingPowerShare(
	user: { stakedLQTY: bigint; stakedOffset: bigint },
	total: { lqty: bigint; offset: bigint },
	nowSec: bigint
): number | null {
	const all = votingPower(total.lqty, total.offset, nowSec);
	if (all <= 0n) return null;
	const own = votingPower(user.stakedLQTY, user.stakedOffset, nowSec);
	return Number((own * SHARE_SCALE) / all) / Number(SHARE_SCALE);
}

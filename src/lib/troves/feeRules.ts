// What the protocol charges for changing an interest rate, and the headroom put
// over a predicted fee. Pure; the predictions themselves are fees.ts.

/**
 * Window after a rate change during which another one is charged an upfront
 * fee (Constants.sol INTEREST_RATE_ADJ_COOLDOWN = 7 days), in seconds.
 */
export const INTEREST_RATE_ADJ_COOLDOWN_SECONDS = 7n * 24n * 60n * 60n;

/**
 * Seconds until a trove may change its interest rate free of the upfront fee,
 * or 0 once the cooldown has elapsed.
 *
 * `lastInterestRateAdjTime` comes from TroveManager.getLatestTroveData; pass
 * null while that read hasn't landed and this returns null rather than
 * guessing that the change is free.
 *
 * @param lastAdjTime - Unix seconds of the last rate adjustment, or null
 * @param nowSeconds - Unix seconds to compare against (defaults to now)
 */
export function secondsUntilRateAdjFree(
	lastAdjTime: bigint | null,
	nowSeconds: bigint = BigInt(Math.floor(Date.now() / 1000))
): bigint | null {
	if (lastAdjTime === null) return null;
	const freeAt = lastAdjTime + INTEREST_RATE_ADJ_COOLDOWN_SECONDS;
	return freeAt > nowSeconds ? freeAt - nowSeconds : 0n;
}

// Headroom over a predicted upfront fee: the fee keeps accruing with the
// branch's average interest rate between prediction and transaction
// inclusion, so the on-chain cap has to sit above the predicted figure or
// the transaction reverts UpfrontFeeTooHigh on an ordinary delay.
const FEE_HEADROOM_NUMERATOR = 110n;
const FEE_HEADROOM_DENOMINATOR = 100n;

/**
 * A predicted upfront fee plus 10% headroom, for use as `maxUpfrontFee`.
 *
 * Preferred over maxUint256 (what the reference frontend passes): the user is
 * shown the predicted fee before signing, so the cap keeps what they actually
 * pay within a bounded distance of that number instead of leaving it open.
 */
export function withFeeHeadroom(predictedFee: bigint): bigint {
	return (predictedFee * FEE_HEADROOM_NUMERATOR) / FEE_HEADROOM_DENOMINATOR;
}

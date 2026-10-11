// What isSafeAccount (safe.ts) refuses a flow with. They live apart from
// safe.ts, which loads wagmi and the read config, so that describing a
// refusal (transactions/startError.ts) loads neither.

export const SAFE_CHECK_FAILED_MESSAGE =
	"Couldn't check whether this account is a Safe, so nothing was sent. Check your connection and try again.";
export const SAFE_UNSUPPORTED_MESSAGE =
	"This account is a Safe, and this site can't follow Safe transactions: it has no Safe Transaction Service set up. Nothing was sent.";

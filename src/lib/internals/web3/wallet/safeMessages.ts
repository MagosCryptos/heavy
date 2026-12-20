// What isSafeAccount (safe.ts) refuses a flow with, and what its wait on a
// proposal fails with. They live apart from safe.ts, which loads wagmi and the
// read config, so that describing a refusal (transactions/startError.ts)
// loads neither.

export const SAFE_CHECK_FAILED_MESSAGE =
	"Couldn't check whether this account is a Safe, so nothing was sent. Check your connection and try again.";
export const SAFE_UNSUPPORTED_MESSAGE =
	"This account is a Safe, and this site can't follow Safe transactions: it has no Safe Transaction Service set up. Nothing was sent.";
export const SAFE_SERVICE_REFUSED_MESSAGE =
	"The Safe Transaction Service refused to answer, so this site can't tell whether your Safe has executed the transaction. It is still in your Safe: Retry looks again and sends nothing twice.";

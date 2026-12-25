// The periods the app waits on: how often a value is read again, how long a
// request gets, when a failed read is tried again, and how long typing must
// pause. They were picked one at a time, twelve values in about 25 places,
// some copies of each other and one (30 s) matching nothing the chain does.
// A value with a reason of its own stays where it is used, under a name;
// tests/unit/architecture/timings.test.ts fails on a bare number anywhere.

/**
 * How often to read again what follows the chain: Ethereum's slot time.
 * Since the Merge a block lands only on a 12 s slot (a missed slot leaves a
 * longer gap, never a shorter one), so a faster re-read spends requests on
 * answers that can't have changed. Mainnet and Sepolia both. Everything a
 * page shows from the chain and a form or a submit acts on is read again at
 * this: loans, prices, Safety Mode, shutdown, quotes, previews, RPC health.
 */
export const BLOCK_TIME_MS = 12_000;

/** Chain figures shown but acted on by no form (the stability pools' totals): every five blocks */
export const SLOW_REFRESH_MS = 5 * BLOCK_TIME_MS;

/** How long a request (the RPC, the subgraph, an API) gets to answer */
export const NETWORK_TIMEOUT_MS = 10_000;

/**
 * How long a read (a Web3Value's) gets before it counts
 * as failed. A read is a few requests, some in turn, each with
 * NETWORK_TIMEOUT_MS; the longest is about a dozen (a large branch's
 * redeemable troves, page by page). This is for a read that never settles,
 * which every ask would otherwise join for ever.
 */
export const READ_TIMEOUT_MS = 12 * NETWORK_TIMEOUT_MS;

// After the first failures in a row, then after each one. The transport has
// already retried each request within the second, so these are for an outage
// longer than that.
const RETRY_BACKOFF_MS = [5_000, 15_000, 45_000];
const RETRY_EVERY_MS = 60_000;

/** How long a read that has failed `failures` times in a row waits before it is tried again */
export function retryDelay(failures: number): number {
	return RETRY_BACKOFF_MS[failures - 1] ?? RETRY_EVERY_MS;
}

/** How long typing must pause before a preview or a quote is read for it */
export const INPUT_DEBOUNCE_MS = 300;

/**
 * What the web3state layer is told of these (its `configure`): it takes its
 * timings from the app that uses it and holds none of the app's. Passed once
 * as the app starts (the root layout), and by the tests' setup. The block
 * time is not among them: the layer reads each chain's off its chain in the
 * wagmi config, where the app's says `BLOCK_TIME_MS` (`internals/web3/config.ts`).
 */
export const WEB3STATE_TIMINGS = {
	readTimeoutMs: READ_TIMEOUT_MS,
	debounceMs: INPUT_DEBOUNCE_MS,
	retryDelay
};

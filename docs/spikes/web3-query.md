# Spike: Web3Query, one layer for every read

Branch `spike/reactive-vs-svelte-query`, after the svelte-query spike (`svelte-query.md`), 2026-11-29. "Web3Query" is the user's name for the layer.

## What it is

- **`utils/reactive/web3Query.svelte.ts`** holds a query-core `QueryObserver` directly and turns it into `$state`. query-core keeps the values by key and shares a read in flight; it never reads on its own (every query is disabled). Web3Query decides when to read, with one set of rules:
  - **join or replace:** a read in flight answers an ask only if it began after the latest transaction landed, and for an argument with the same fields; otherwise it is cancelled and read again. This works whether or not a value is held, which query-core's own `cancelRefetch` doesn't.
  - **one set of flags:** `error` is null while a read runs, while `failed` and `lastFailure` stay set through a reload.
  - **logging:** a run of failures is logged once.
  - **optional behaviours:** retry after a failure (5, 15, 45 s, then every minute), keep the last value while a new key loads, empty the value on a failure.
  - **timers:** `poll.ts`'s, so a hidden tab is handled one way for everything.
- **`CachedResource`** (a store's value: `fetch(arg)`, `start(ms)`, `clear()`) and **`DerivedResource`** (a value from reactive inputs, with the debounce) are now thin wrappers over it. Their public API is unchanged.
- **Keyed sources.** A `DerivedResource` source may return `{ key, read }` instead of a closure. The same key again reads nothing, however the objects behind it were rebuilt, and every resource with that key shares one read and its value. A key the page comes back to shows its value at once while it is read again; values nothing shows are kept for 5 minutes. Moved to keys: the wallet balances (`walletBoldBalance`, `walletCollateralBalance`, `accountTokenBalances`, everything through `walletResource`), the loan page's surplus and zapper reads, and the upfront fee.
- **The block clock** (`utils/reactive/blockClock.ts`). Everything read once a block now runs on one beat instead of a timer each:
  - stores polled at `BLOCK_TIME_MS`, the troves store's live figures, the loan, redeem and account models, `MatchedQuote`, and txContext's check for waiting transactions;
  - `rpcHealth` reads the block number for it, so a beat that finds no new block reads nothing;
  - a beat whose block number can't be read still ticks, so the reads' own failures still raise the RPC-down banner.

## Evidence

- **The whole suite passes on it:** 3,382 tests, plus the two svelte-query findings pinned with `it.fails`. It was green after the core, again after the keyed sources, and again after the clock.
- **Test changes:**
  - **Hidden tab:** two tests now hide the tab as a browser does, setting both `hidden` and `visibilityState` and firing a bubbling event from the document. They used to set only what query-core reads.
  - **Retry:** one `LoanScreen` test now waits for the first read to land before pressing Retry. The core starts a read synchronously, so a Retry during the first read joins it.
  - **Troves:** the troves test captures `everyBlock` instead of `poll`.
  - **Cache between tests:** the global setup forgets keyed values after each test.
  - **New tests:** a core test, five keyed-source tests and five clock tests.
- **Broken on purpose:** each changed line was broken alone and the tests run.
  - Core: 11 of its 12 lines fail tests when broken. The twelfth was a dead guard and was removed. "Mark a replaced read at once" first survived; it now has its own test.
  - Keyed sources: 4 of 4. Clock: 5 of 5.
- **The review's bug, structurally:** with `LoanScreen`'s per-block guard taken out (its source reading the rebuilt trove object), all 24 of its tests pass on a keyed source. As a closure, the source fails 2: the very bug the 2026-11-29 review fixed by hand.

## Costs

|                                                                                     | main      | branch              |
| ----------------------------------------------------------------------------------- | --------- | ------------------- |
| Code lines (`cachedResource`, `derivedResource`, plus `web3Query` and `blockClock`) | 296       | 486                 |
| JS, concatenated, gzipped (Sepolia build)                                           | 1,056,613 | 1,059,439 (+2.8 KB) |

The layer is no line-count win while both wrappers keep their APIs. Lines would come off only by keying the remaining sites and dropping the closure path, and the per-block guards in `LoanTab`, `LoanScreen` and `RateChangeForm`. That is not a large saving.

## Requests

All JSON-RPC requests from the Sepolia build in headless Chrome, with no wallet, main against the branch, two runs each, alternating:

|                                                                 | main                                                     | branch             |
| --------------------------------------------------------------- | -------------------------------------------------------- | ------------------ |
| Dashboard, 70 s                                                 | 26, 32 requests (25, 31 `eth_call`; 1 `eth_blockNumber`) | 32, 27 (26, 21; 6) |
| Dashboard, then Account looked up for the fixture account, 78 s | 49, 49 (48, 48; 1)                                       | 39, 49 (32, 42; 7) |
| Request bytes, the second walk                                  | 133 KB, 133 KB                                           | 99 KB, 127 KB      |

No saving on the dashboard. Its once-a-block stores start together on mount, so their timers were already in step, and viem already batched their calls. Where readers start at different moments (the account page after the dashboard), the branch sent fewer `eth_call`s in both runs, 33% and 12% fewer. But it adds one `eth_blockNumber` per beat, so the totals came out 20% lower in one run and equal in the other. A beat skips its reads only when it finds no new block, and Sepolia, like mainnet, makes one every 12 s, so whether a beat skips is down to phase. The clock's case is consistency (every figure read again at the same moment, and ready to pin to one block), not fewer requests.

## What was not done

- **Not keyed yet:** the remaining `DerivedResource` sites (quotes, previews, the account page's reads), and `CachedResource`'s stores, which already have keys.
- **No snapshot pinning:** reads are not pinned to the clock's block number (`blockNumber` on each `eth_call`). That would make every figure on a page come from the same block.
- **Not rewired:** `rpcHealth` keeps its own check (spared whenever any read answers), and the three hand-written loaders still use `sequenceGuard`.
- **Browser tiers:** neither the Playwright tier nor the Sepolia journeys were run on the branch; the user said there was no need.

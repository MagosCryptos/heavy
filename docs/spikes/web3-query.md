# Spike: Web3Query, one layer for every read

Branch `spike/reactive-vs-svelte-query`, after the svelte-query spike (`svelte-query.md`), 2026-11-29. "Web3Query" is the user's name for the layer. It was built in four steps: the core under the two old classes (5b62061), keyed sources (db66b72), the block clock (a901e81), then the core alone, with `CachedResource` and `DerivedResource` gone (e885f3c). This page describes where it ended.

## What it is

- **`utils/reactive/web3Query.svelte.ts`** holds a query-core `QueryObserver` directly and turns it into `$state`. query-core keeps the values by key and shares a read in flight; it never reads on its own (every query is disabled). Web3Query decides when to read, with one set of rules:
  - **join or replace:** a read in flight answers an ask only if it began after the latest transaction landed, and for an argument with the same fields; otherwise it is cancelled and read again. This works whether or not a value is held, which query-core's own `cancelRefetch` doesn't.
  - **one set of flags:** `error` is null while a read runs, while `failed` and `lastFailure` stay set through a reload.
  - **logging:** a run of failures is logged once.
  - **optional behaviours:** retry after a failure (5, 15, 45 s, then every minute), keep the last value while a new key loads, empty the value on a failure.
  - **timers:** `poll.ts`'s, so a hidden tab is handled one way for everything.
- **Two ways in, one class.**
  - **A store** holds a `Web3Query` as a field, given `key` and `read`, with `argKey` for a value read per account. It uses `fetch(arg)`, `start(ms)` and `clear()`, and `invalidatedBy` re-reads it after a transaction once it has been asked for. That is all of what `CachedResource` was; the 24 store fields changed only their class name.
  - **A component's value** is `derivedQuery(source, options)`, which returns the same `Web3Query`. Its source returns null, or `{ key, read }`: the key names the inputs, so the same key again reads nothing, however the objects behind it were rebuilt, and every value with that key shares one read. A key the page comes back to shows its value at once while it is read again. `forgetUnshown` drops a value once nothing shows it, for what was typed in or quoted: the upfront fee, the sBOLD previews, the leverage and close quotes, the redemption simulation, a pasted delegate, a trove's latest debt. Balances, positions and the delegate lists stay cached, and that set is bounded by the accounts and troves a session looks at, so nothing needs a collection timer. `debounce` waits for typing to stop.
- **Every derived read is keyed.** The closure form is gone, and with it `LoanScreen`'s guard against re-reading every block. What `DerivedResource` called `error`, the failure kept through a reload, is `lastFailure` (`error` is null while a read runs); `MatchedQuote` and `CloseLoanForm`, the two that read it, now read `lastFailure`. `MatchedQuote` names its quote (`openLeverage`, `leverageChange`) so two forms with the same inputs don't share one.
- **The block clock** (`utils/reactive/blockClock.ts`). Everything read once a block now runs on one beat instead of a timer each:
  - stores polled at `BLOCK_TIME_MS`, the troves store's live figures, the loan, redeem and account models, `MatchedQuote`, and txContext's check for waiting transactions;
  - `rpcHealth` reads the block number for it, so a beat that finds no new block reads nothing;
  - a beat whose block number can't be read still ticks, so the reads' own failures still raise the RPC-down banner.

## Evidence

- **The whole suite passes on it:** 3,385 tests, plus the two svelte-query findings pinned with `it.fails`. It was green after each of the four steps. The old classes' own tests now run against `Web3Query` and `derivedQuery`: `web3QueryStore.svelte.test.ts` and `derivedQuery.svelte.test.ts`. A test's bare load is keyed by its input and forgotten once unshown, which is what a closure was.
- **Test changes:**
  - **Hidden tab:** two tests now hide the tab as a browser does, setting both `hidden` and `visibilityState` and firing a bubbling event from the document. They used to set only what query-core reads.
  - **Retry:** one `LoanScreen` test now waits for the first read to land before pressing Retry. The core starts a read synchronously, so a Retry during the first read joins it.
  - **Troves:** the troves test captures `everyBlock` instead of `poll`.
  - **Cache between tests:** the global setup forgets derived values after each test. Not the stores' values: emptying the whole cache leaves a store's observer on a query that is no longer in it.
  - **`MatchedQuote`:** its tests pass the quote's name.
  - **New tests:** a core test, five keyed-source tests, five clock tests, and three for the debounce and refresh guards. The old `DerivedResource` had no test for those three either: they survived being broken until these were written.
- **Broken on purpose:** each changed line was broken alone and the tests run.
  - Core: 11 of its 12 lines fail tests when broken. The twelfth was a dead guard and was removed. "Mark a replaced read at once" first survived; it now has its own test.
  - Keyed sources: 4 of 4. Clock: 5 of 5.
  - The merge: 12 lines broken. Three survived, the refresh and debounce guards, and now have tests. One was dead (a store's value unregistering its invalidation on `destroy`, which no store reaches) and was removed.
- **The review's bug, structurally:** with `LoanScreen`'s per-block guard taken out (its source reading the rebuilt trove object), all 24 of its tests pass on a keyed source. As a closure, the source fails 2: the very bug the 2026-11-29 review fixed by hand.

## Costs

|                                            | main                                              | branch                                 |
| ------------------------------------------ | ------------------------------------------------- | -------------------------------------- |
| Code lines of the layer                    | 296 (`cachedResource` 176, `derivedResource` 120) | 413 (`web3Query` 375, `blockClock` 38) |
| Lines elsewhere in `src` (mostly the keys) |                                                   | +301, −226                             |
| JS, concatenated, gzipped (mainnet build)  | 1,060,643                                         | 1,062,440 (+1.8 KB)                    |

With the wrappers it was 486 lines of layer. Without them it is 413, still more than main: the core holds both old classes' rules plus the block clock's hook, and `derivedQuery`. The gain is one set of rules and keys, not fewer lines.

## Requests

All JSON-RPC requests from the Sepolia build in headless Chrome, with no wallet, main against the branch, two runs each, alternating:

|                                                                 | main                                                     | branch             |
| --------------------------------------------------------------- | -------------------------------------------------------- | ------------------ |
| Dashboard, 70 s                                                 | 26, 32 requests (25, 31 `eth_call`; 1 `eth_blockNumber`) | 32, 27 (26, 21; 6) |
| Dashboard, then Account looked up for the fixture account, 78 s | 49, 49 (48, 48; 1)                                       | 39, 49 (32, 42; 7) |
| Request bytes, the second walk                                  | 133 KB, 133 KB                                           | 99 KB, 127 KB      |

No saving on the dashboard. Its once-a-block stores start together on mount, so their timers were already in step, and viem already batched their calls. Where readers start at different moments (the account page after the dashboard), the branch sent fewer `eth_call`s in both runs, 33% and 12% fewer. But it adds one `eth_blockNumber` per beat, so the totals came out 20% lower in one run and equal in the other. A beat skips its reads only when it finds no new block, and Sepolia, like mainnet, makes one every 12 s, so whether a beat skips is down to phase. The clock's case is consistency (every figure read again at the same moment, and ready to pin to one block), not fewer requests.

## What was not done

- **No snapshot pinning:** reads are not pinned to the clock's block number (`blockNumber` on each `eth_call`). That would make every figure on a page come from the same block.
- **Not rewired:** `rpcHealth` keeps its own check (spared whenever any read answers), and the three hand-written loaders still use `sequenceGuard`.
- **Browser tiers:** neither the Playwright tier nor the Sepolia journeys were run on the branch; the user said there was no need.

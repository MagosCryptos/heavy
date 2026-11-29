# Spike: Web3Query, one layer for every read

Branch `spike/reactive-vs-svelte-query`, after the svelte-query spike (`svelte-query.md`), 2026-11-29. "Web3Query" is the user's name for the layer. It was built in steps:

1. the core under the two old classes (5b62061);
2. keyed sources (db66b72);
3. the block clock (a901e81);
4. the core alone, with `CachedResource` and `DerivedResource` gone (e885f3c);
5. a pass to make it right: one failure flag, its own directory behind one entry point, two kinds on one base, names by meaning, the experimental code removed (b2a51e6 to dedec03).

This page describes where it ended.

## What it is

`src/lib/query/`, imported only through `index.ts` (`tests/unit/architecture/queryEntry.test.ts`). Its own `CLAUDE.md` is the reference; in short:

- **`Web3Query<T>`** (`web3Query.svelte.ts`) is the abstract base, and the type a holder names: `current`, `loading`, `error`, `updatedAt` in `$state`, and `refresh()`. It holds a query-core `QueryObserver` and the rules:
  - **join or replace:** a read in progress answers an ask only when it began after the latest transaction landed, for the same input; any other is cancelled and read again. This holds whether or not a value is held, which query-core's own `cancelRefetch` doesn't.
  - **one failure flag:** `error`, the failure of the latest read that settled, kept while the next runs, so a polled value's alert doesn't flicker. It replaced three: `error` (null while a read ran), `failed` and `lastFailure`, plus `failedAt`.
  - **a retry:** at `retryDelay` for the kinds that retry.
- **`StoreQuery<T, A>`** (`storeQuery.svelte.ts`): a store's, made once as its field with `label`, `key` and `read`. It has `refresh()`, `readFor(account)`, `refreshEvery(ms)` and `forget()`, and the options `argKey`, `invalidatedBy`, `dropOnFailure` and `retry`.
- **`derivedQuery(source, options)`** (`derivedQuery.svelte.ts`): a component's. The source returns null or `{ key, read }`, and the same key again reads nothing.
  - `refresh()` follows inputs that changed in the same flush before it reads. That replaced the `inputsMoved` hook the base used to take.
  - `forgetUnshown` drops what was typed in or quoted once nothing shows it.
- **The block clock** (`blockClock.svelte.ts`):
  - `everyBlock` is one beat for everything read once a block, so those reads go out together and viem batches them;
  - `refreshEveryBlock(...queries)` is the component's helper; five models used to write that `$effect` by hand.
  - The clock no longer reads the block number: that cost a request each beat, and the skip it bought almost never fires, since the beat and the slot are both 12 s.
- **Also in the directory:** `cache.ts` (the client, `hashKey`, `readShared`), `invalidation.ts`, `poll.ts` and `sequenceGuard.ts`. `utils/reactive/` is gone.
- **Names by meaning:**
  - `fetch()` became `refresh()`, and `fetch(arg)` became `readFor(arg)`;
  - `start(ms)` became `refreshEvery(ms)`, and `clear()` became `forget()`;
  - `lastUpdated` became `updatedAt`, `DerivedLoad` became `KeyedRead`, and `walletResource` became `walletQuery`.
  - `fallbackMessage` is gone: every store set it to its default, `Failed to <label>`, but for two.
- **`liquityStats`** passes `retry` and dropped its hand-written backoff.
- **The stores that read in sequence** (`troves`, `governance`) keep retry off: a step read again alone would leave the steps after it undone.
- **Removed:** the first spike's svelte-query adapter, its tests, and the `@tanstack/svelte-query` dependency with its override. `package.json` and `bun.lock` are main's again.

## Evidence

- **The whole suite passes:** 3,344 tests, after each step. It is fewer than before only because the first spike's tests were removed.
- **The pass's new tests:**
  - a failure kept while the next read runs, for a value held and for one never read;
  - `forget()` stops a retry;
  - `liquityStats` retries on its own, and counts a read two callers shared once;
  - the entry-point guard, which fails on an import past `index.ts`.
- **The timings guard** looked for a bare number passed to `start(`. Once `start` was renamed it would have missed `refreshEvery(60_000)`, so it looks for `refreshEvery(` now, and its own test fails with the old pattern.
- **Broken on purpose:** each changed line was broken alone and the tests run.
  - **The failure flag:** setting `error` while a read runs; `liquityStats` without `retry`; `ensureLoaded` reading during a failure. 3 of 3 fail.
  - **The retry:** the retry kept after `forget()`. Fails.
  - **The move:** a derived `refresh()` that doesn't follow the inputs, or ignores a wait; `forget()` keeping the argument. 3 of 3 fail.
  - **The helper:** `refreshEveryBlock` dropping one query fails 8 tests.
  - **The clock:** a value started at `BLOCK_TIME_MS` on a timer of its own instead of the beat. Fails.
- **Before the pass:**
  - Core: 11 of its 12 lines failed tests when broken, and the twelfth was a dead guard, since removed.
  - Keyed sources: 4 of 4. Clock: 5 of 5. Merge: 12 lines broken, and the three that survived (the refresh and debounce guards) got tests.
  - With `LoanScreen`'s per-block guard taken out, all 24 of its tests pass on a keyed source; as a closure, the source fails 2.

## Costs

|                                          | main                                              | branch                                                                                            |
| ---------------------------------------- | ------------------------------------------------- | ------------------------------------------------------------------------------------------------- |
| Code lines of the layer                  | 296 (`cachedResource` 176, `derivedResource` 120) | 414 (`web3Query` 213, `storeQuery` 82, `derivedQuery` 61, `cache` 27, `blockClock` 23, `index` 8) |
| JS, concatenated, gzipped, mainnet build | 1,059,727                                         | 1,059,431 (−296 bytes)                                                                            |

Both builds were measured the same way on the same day. The earlier pair (main 1,060,643, the branch 1.8 KB more) was taken differently: main itself measures 916 bytes less by today's command, so only a same-day pair compares.

- **Lines:** the layer is the size it was before the pass (413) and 118 lines over main's.
- **What the pass removed:** three flags, an option, the clock's block read and the `inputsMoved` hook.
- **What it added:** the entry point, the helper, and two public kinds, each with its own options type and imports.
- **What the layer holds that main's classes did not:** the block clock, and both old classes' rules in one place. The gain is one set of rules, keys that make the per-block re-read bug impossible, and a boundary nothing outside can reach past. It is not fewer lines.

## Requests

All JSON-RPC requests from the Sepolia build in headless Chrome, with no wallet, main against the branch, two runs each, alternating. This was measured before the pass, while the clock still read the block number on every beat:

|                                                                 | main                                                     | branch             |
| --------------------------------------------------------------- | -------------------------------------------------------- | ------------------ |
| Dashboard, 70 s                                                 | 26, 32 requests (25, 31 `eth_call`; 1 `eth_blockNumber`) | 32, 27 (26, 21; 6) |
| Dashboard, then Account looked up for the fixture account, 78 s | 49, 49 (48, 48; 1)                                       | 39, 49 (32, 42; 7) |

- **The dashboard:** no saving. Its once-a-block stores already started together, and viem already batched them.
- **Readers that start at different moments** (the account page after the dashboard): the beat sent 33% and 12% fewer `eth_call`s.
- **The block number:** its extra read per beat ate that saving, and is now gone. Not measured again since.

## What was not done

- **No snapshot pinning:** reads are not pinned to one block number (`blockNumber` on each `eth_call`). That would bring the clock's block read back with a purpose, so that every figure on a page comes from the same block.
- **Not rewired:**
  - `rpcHealth` keeps its own check;
  - `troves` and `governance` keep one sequence guard each over their queries;
  - the stores' own method names (`fetchTroves`, `startAutoRefresh`, `clear`) are the stores' API and were left.
- **Browser tiers:** neither the Playwright tier nor the Sepolia journeys were run on the branch; the user said there was no need.

# Spike: Web3Query, one layer for every read

Branch `spike/reactive-vs-svelte-query`, after the svelte-query spike (`svelte-query.md`), 2026-11-29. "Web3Query" is the user's name for the layer. It was built in steps:

1. the core under the two old classes (5b62061);
2. keyed sources (db66b72);
3. the block clock (a901e81);
4. the core alone, with `CachedResource` and `DerivedResource` gone (e885f3c);
5. a pass to make it right: one failure flag, its own directory behind one entry point, names by meaning, the experimental code removed (b2a51e6 to dedec03);
6. one concrete class, where what it is given decides how it reads, and the cache and the timer behind the entry point (2267451, 5766ee9).

This page describes where it ended.

## What it is

`src/lib/query/`, imported only through `index.ts` (`tests/unit/architecture/queryEntry.test.ts`). Its own `CLAUDE.md` is the reference; in short:

- **`Web3Query<T, A>`** (`web3Query.svelte.ts`) is the one class: `current`, `loading`, `error`, `updatedAt` in `$state`; `refresh()`, `readFor(arg)`, `refreshEvery(ms)`, `forget()`. A caller doesn't choose an implementation; what it gives decides how it reads:
  - **`key` and `read`:** a value asked for, as a store holds one. It reads when asked, with `argKey` per account, `dropOnFailure` for a value that is acted on, and `retry` off by default, since whoever asks reads again.
  - **`source`:** a value read for a component's inputs, made while the component initialises and gone with it. The source returns null or `{ key, read }`, and the same key again reads nothing. `refresh()` follows inputs that changed in the same flush before it reads, which replaced the `inputsMoved` hook the old base took. It has `debounce`, `keepWhileLoading` and `forgetUnshown`, and `retry` is on by default, since nothing else would read it again.
  - **The rules,** for both: join or replace (a read in progress answers an ask only when it began after the latest transaction landed, for the same input; any other is cancelled and read again, with or without a value held, which query-core's own `cancelRefetch` doesn't do), one failure flag, and the retry.
  - **One failure flag:** `error`, the failure of the latest read that settled, kept while the next runs, so a polled value's alert doesn't flicker. It replaced three: `error` (null while a read ran), `failed` and `lastFailure`, plus `failedAt`.
  - **On the way to one class,** it was briefly an abstract base with two subclasses (`StoreQuery`, `derivedQuery`), which made the caller pick an implementation. Merging them dropped 53 lines.
- **The block clock** (`blockClock.svelte.ts`):
  - `everyBlock` is one beat for everything read once a block, so those reads go out together and viem batches them;
  - `refreshEveryBlock(...queries)` is the component's helper; five models used to write that `$effect` by hand.
  - The clock no longer reads the block number: that cost a request each beat, and the skip it bought almost never fires, since the beat and the slot are both 12 s.
- **The entry point** exports `Web3Query`, the clock and invalidation, nothing of the cache. `cache.ts` holds the client and `hashKey`, which only the class and the tests use.
- **`readShared` is gone:** the branch figures that `safetyMode`, `stats` and `pools` share are one `Web3Query` in `internals/troves/branchFigures.ts`, so the sharing is the layer's own rule.
- **The generic helpers** (`poll`, the hidden-tab interval, and `sequenceGuard`) are in `utils/`. `rpcHealth`'s once-a-block check runs on the beat, and only `governance`'s one-second countdown, which reads nothing, still uses `poll` directly. `utils/reactive/` is gone.
- **Names by meaning:**
  - `fetch()` became `refresh()`, and `fetch(arg)` became `readFor(arg)`;
  - `start(ms)` became `refreshEvery(ms)`, and `clear()` became `forget()`;
  - `lastUpdated` became `updatedAt`, `DerivedLoad` became `KeyedRead`, `walletResource` became `walletQuery`, and `derivedQuery(source, options)` became `new Web3Query({ ...options, source })`.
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
  - the entry-point guard, which fails on an import past `index.ts`;
  - a value asked for keeps its object when an equal one lands, and a value for inputs forgets what its key holds on `forget()`;
  - a store's `forget()` leaves another store whose key begins with its own, and a value kept fresh is read after a transaction even once forgotten (both from a third party's review, below).
- **The timings guard** looked for a bare number passed to `start(`. Once `start` was renamed it would have missed `refreshEvery(60_000)`, so it looks for `refreshEvery(` now, and its own test fails with the old pattern.
- **Broken on purpose:** each changed line was broken alone and the tests run.
  - **The failure flag:** setting `error` while a read runs; `liquityStats` without `retry`; `ensureLoaded` reading during a failure. 3 of 3 fail.
  - **The retry:** the retry kept after `forget()`. Fails.
  - **The move:** a derived `refresh()` that doesn't follow the inputs, or ignores a wait; `forget()` keeping the argument. 3 of 3 fail.
  - **The helper:** `refreshEveryBlock` dropping one query fails 8 tests.
  - **The clock:** a value started at `BLOCK_TIME_MS` on a timer of its own instead of the beat. Fails.
  - **One class:** what the shape decides, each broken alone: no retry by default for a source, or a retry for a key; structural sharing for a source, or none for a key; `keepWhileLoading` ignored; a source's invalidation outliving its component, or waiting to be asked. 8 of 8 fail. Before the sharing and `forget` tests were written, those two survived.
  - **The boundary:** `readBranchFigures` reading on its own, or not throwing a failed read; `rpcHealth` not checking on the beat. 3 of 3 fail.
- **Before the pass:**
  - Core: 11 of its 12 lines failed tests when broken, and the twelfth was a dead guard, since removed.
  - Keyed sources: 4 of 4. Clock: 5 of 5. Merge: 12 lines broken, and the three that survived (the refresh and debounce guards) got tests.
  - With `LoanScreen`'s per-block guard taken out, all 24 of its tests pass on a keyed source; as a closure, the source fails 2.

## Costs

|                                          | main                                              | branch                                                        |
| ---------------------------------------- | ------------------------------------------------- | ------------------------------------------------------------- |
| Code lines of the layer                  | 296 (`cachedResource` 176, `derivedResource` 120) | 361 (`web3Query` 317, `blockClock` 23, `cache` 18, `index` 3) |
| JS, concatenated, gzipped, mainnet build | 1,059,727                                         | 1,060,155 (+428 bytes)                                        |

Both builds were measured the same way on the same day. The earlier pair (main 1,060,643, the branch 1.8 KB more) was taken differently: main itself measures 916 bytes less by today's command, so only a same-day pair compares. With two classes the branch measured 296 bytes under main; at this size the difference is noise.

- **Lines:** 65 over main's two classes, down from 413 before the pass and 414 with two classes. `invalidation.ts` (37) is left out on both sides, as main had it too.
- **What the pass removed:** three flags, an option, the clock's block read, the `inputsMoved` hook, `readShared`, and the choice between two kinds.
- **What it added:** the entry point, `refreshEveryBlock`, and the two option shapes the constructor takes.
- **What the layer holds that main's classes did not:** the block clock, and both old classes' rules in one place. The gain is one set of rules, keys that make the per-block re-read bug impossible, and a boundary nothing outside can reach past.

## A third party's review

Seven cases, each run against the class:

- **Not reproduced:**
  - a read at construction (0 reads);
  - an extra read after debounced typing (one read for D when typing is faster than the wait, and one per settled input when slower);
  - the old key's error shown on a switch (null at once, even onto a key another query is reading);
  - a read on focus (none).
- **Default options:** the first and the last of those, and a second read in the hung case, are what query-core does with its own defaults, which the app's client turns off.
- **Partly real, and left:** a read that never settles is joined for ever, and `loading` stays true. Every request has `NETWORK_TIMEOUT_MS`, so a read settles unless a reader awaits something that has none.
- **Real, and fixed:**
  - **A forgotten value a page polls:** after `forget()` it was still polled but skipped by transactions. A value kept fresh now counts as asked for.
  - **Keys that begin alike:** `forget()` on a value read per argument also emptied another store whose key began with the same element. A static guard (`cacheKeys.test.ts`) used to forbid such keys. The argument is now its key's last element as `{ arg }`, which no store's key holds, so `forget()` takes only its own values and the guard is gone.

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
  - `troves` and `governance` keep one sequence guard each over their queries (`utils/sequenceGuard.ts`);
  - the stores' own method names (`fetchTroves`, `startAutoRefresh`, `clear`) are the stores' API and were left.
- **Browser tiers:** neither the Playwright tier nor the Sepolia journeys were run on the branch; the user said there was no need.

# Spike: Web3Query, one layer for every read

A dated record of how the layer was built; the reference is `src/lib/query/CLAUDE.md`. Changed since by fix/query-review (206ebe7: the read's signal, `ensureLoaded`, `hashKey` hardened, the guard on where a `Web3Query` is made, the troves on `invalidatedBy`) and spike/query-findings (a resource's read given `previous`, `quoteBound` in place of `MatchedQuote`'s set-aside quote, a shared key from one function and its guard), and the browser tiers (Playwright, the Sepolia journeys) have run green on it since.

Branch `spike/reactive-vs-svelte-query`, after the svelte-query spike (`svelte-query.md`), 2026-11-29. "Web3Query" is the user's name for the layer. It was built in steps:

1. the core under the two old classes (5b62061);
2. keyed sources (db66b72);
3. the block clock (a901e81);
4. the core alone, with `CachedResource` and `DerivedResource` gone (e885f3c);
5. a pass to make it right: one failure flag, its own directory behind one entry point, names by meaning, the experimental code removed (b2a51e6 to dedec03);
6. one concrete class, where what it is given decides how it reads, and the cache and the timer behind the entry point (2267451, 5766ee9);
7. after a third party's structural review, two classes by who owns the value, `Web3Query` and `Web3Resource`, on one core with a read deadline.

This page describes where it ended.

## What it is

`src/lib/query/`, imported only through `index.ts` (`tests/unit/architecture/queryEntry.test.ts`). Its own `CLAUDE.md` is the reference; in short:

- **Two classes, by who owns the value,** on one core that the index doesn't export:
  - **`Web3Query<T, A>`** (`web3Query.svelte.ts`) is a store's value: asked for under a key, shared by everything that asks for that key, and kept for the life of the page. It has `refresh()`, `readFor(arg)`, `refreshEvery(ms)` and `forget()`; `argKey` per account; `dropOnFailure` for a value that is acted on; and `retry`, off by default since whoever asks reads again. It keeps the object it holds when an equal value lands.
  - **`Web3Resource<T>`** (`web3Resource.svelte.ts`) is a component's value: read for the component's inputs, made while the component initialises and gone with it. Its source returns null or `{ key, read }`, and the same key again reads nothing. `refresh()` follows inputs that changed in the same flush before it reads, which replaced the `inputsMoved` hook. It has `debounce`, `keepWhileLoading` and `forgetUnshown`, and always retries, since nothing else would read it again. Its value is the object its read returned (`MatchedQuote` tells quotes apart by identity).
  - **`QueryCore<T>`** (`core.svelte.ts`) holds the rules both share and the `$state` both show (`current`, `loading`, `error`, `updatedAt`):
    - join or replace: a read in progress answers an ask only when it began after the latest transaction landed, for the same input; any other is cancelled and read again, with or without a value held, which query-core's own `cancelRefetch` doesn't do;
    - a two-minute deadline (`READ_TIMEOUT_MS`), so a read that never settles can't hold every ask and every poll that joins it;
    - one failure flag;
    - the retry.
  - **One failure flag:** `error`, the failure of the latest read that settled, kept while the next runs, so a polled value's alert doesn't flicker. It replaced three, `error` (null while a read ran), `failed` and `lastFailure`, plus `failedAt`.
  - **How it got here:**
    - First it was an abstract base with `StoreQuery` and `derivedQuery`, named by where each is used. Callers named the base, so it read as two implementations of one thing.
    - Then it was one class, where what it was given decided how it read. That meant a mode checked in 8 of its methods, options kept apart by `never` fields, and a `forget()` on a component's value that nothing called.
    - The split now follows ownership, and each class carries only what applies to it.
- **The block clock** (`blockClock.svelte.ts`):
  - `everyBlock` is one beat for everything read once a block, so those reads go out together and viem batches them;
  - `refreshEveryBlock(...queries)` is the component's helper; five models used to write that `$effect` by hand.
  - The clock no longer reads the block number: that cost a request each beat, and the skip it bought almost never fires, since the beat and the slot are both 12 s.
- **The entry point** exports `Web3Query`, `Web3Resource`, the clock and invalidation, nothing of the cache or the core. `cache.ts` holds the client and `hashKey`, which only the core, `Web3Query` and the tests use. `enabled: false` is set on each observer as well as on the client.
- **`readShared` is gone:** the branch figures that `safetyMode`, `stats` and `pools` share are one `Web3Query` in `internals/troves/branchFigures.ts`, so the sharing is the layer's own rule.
- **The generic helpers** (`poll`, the hidden-tab interval, and `sequenceGuard`) are in `utils/`. `rpcHealth`'s once-a-block check runs on the beat, and only `governance`'s one-second countdown, which reads nothing, still uses `poll` directly. `utils/reactive/` is gone.
- **Names by meaning:**
  - `fetch()` became `refresh()`, and `fetch(arg)` became `readFor(arg)`;
  - `start(ms)` became `refreshEvery(ms)`, and `clear()` became `forget()`;
  - `lastUpdated` became `updatedAt`, `DerivedLoad` became `KeyedRead`, `walletResource` became `walletQuery`, and `derivedQuery(source, options)` became `new Web3Resource({ ...options, source })`.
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
  - **The split,** run again on the two classes and the core: each class's retry and sharing default turned around, `keepWhileLoading` ignored, a resource's invalidation outliving its component, its refresh not following inputs or ignoring a wait, a key change that keeps waiting, `forget()` taking every prefix, polls not counting as asking, `dropOnFailure` ignored, any read in progress joined. 13 of 13 fail.
  - **The deadline:** removed, two tests fail; never cleared, the test for a stray timer fails.
- **Before the pass:**
  - Core: 11 of its 12 lines failed tests when broken, and the twelfth was a dead guard, since removed.
  - Keyed sources: 4 of 4. Clock: 5 of 5. Merge: 12 lines broken, and the three that survived (the refresh and debounce guards) got tests.
  - With `LoanScreen`'s per-block guard taken out, all 24 of its tests pass on a keyed source; as a closure, the source fails 2.

## Costs

|                                          | main                                              | branch                                                                                      |
| ---------------------------------------- | ------------------------------------------------- | ------------------------------------------------------------------------------------------- |
| Code lines of the layer                  | 296 (`cachedResource` 176, `derivedResource` 120) | 419 (`core` 201, `web3Query` 96, `web3Resource` 77, `blockClock` 23, `cache` 18, `index` 4) |
| JS, concatenated, gzipped, mainnet build | 1,059,727                                         | 1,061,054 (+1,327 bytes)                                                                    |

Both builds were measured the same way on the same day. The earlier pair (main 1,060,643, the branch 1.8 KB more) was taken differently: main itself measures 916 bytes less by today's command, so only a same-day pair compares. Along the way it measured 296 bytes under main (abstract base and subclasses) and 428 over (one class).

- **Lines:** 123 over main's two classes. One class was 361; the split adds 58 back: each class's own options type and imports, and the deadline (12). Before the pass it was 413. `invalidation.ts` (37) is left out on both sides, as main had it too.
- **What the pass removed:** three flags, an option, the clock's block read, the `inputsMoved` hook, `readShared`, and the choice between two kinds.
- **What it added:** the entry point, `refreshEveryBlock`, the read deadline, and a class for each owner.
- **What the layer holds that main's classes did not:** the block clock, and both old classes' rules in one place. The gain is one set of rules, keys that make the per-block re-read bug impossible, and a boundary nothing outside can reach past.

## A third party's review

Seven cases, each run against the class:

- **Not reproduced:**
  - a read at construction (0 reads);
  - an extra read after debounced typing (one read for D when typing is faster than the wait, and one per settled input when slower);
  - the old key's error shown on a switch (null at once, even onto a key another query is reading);
  - a read on focus (none).
- **Default options:** the first and the last of those, and a second read in the hung case, are what query-core does with its own defaults, which the app's client turns off.
- **Partly real, and later fixed:** a read that never settles was joined for ever, and `loading` stayed true. Every request has `NETWORK_TIMEOUT_MS`, so a read settles unless a reader awaits something that has none. The core now fails a read after `READ_TIMEOUT_MS`.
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

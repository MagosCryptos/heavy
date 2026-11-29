# Web3Query (`src/lib/query/`)

How the app reads the chain, the subgraph and the APIs, and keeps what it read. Everything outside this directory imports it from `index.ts` (`#lib/query/index.js`), and `tests/unit/architecture/queryEntry.test.ts` fails on an import past it; tests may reach the files behind it. The index exports `Web3Query`, the block clock (`everyBlock`, `refreshEveryBlock`) and invalidation (`DataTag`, `DATA_TAGS`, `invalidate`, `onInvalidate`), and nothing of the cache. The layer imports only `utils` (`timing.ts`, `poll.ts`) and sits right above it in the layers table, so a reader in `internals/` can hold a Web3Query too (`internals/troves/branchFigures.ts`).

- `web3Query.svelte.ts` - `Web3Query<T, A>`, the one class: `current`, `loading`, `error`, `updatedAt` in `$state`; `refresh()`, `readFor(arg)`, `refreshEvery(ms)`, `forget()`. It holds the rules, below
- `cache.ts` - the one `QueryClient` (`@tanstack/query-core`), which keeps each value by key and shares a read in progress, and reads nothing on its own (every query is disabled, never retried, never collected); `hashKey` (bigints in keys). Only the class and the tests use it
- `blockClock.svelte.ts` - `everyBlock(tick)`, the one beat (`BLOCK_TIME_MS`) that everything read once a block shares, so their reads go out together and viem batches them; `refreshEveryBlock(...queries)` for a component
- `invalidation.ts` - `DataTag`, `invalidate` (txContext, after a flow), `onInvalidate`, and the count `invalidate` raises before it runs the refreshes

## What it is given says how it reads

- **A `key` and a `read`:** a value asked for, as a store holds one (made once, as its field, for the life of the page). It reads nothing until asked:
  - `refresh()` reads now, or joins;
  - `readFor(account)` reads that account's value, which `current` shows from then on;
  - `refreshEvery(ms)` reads now unless a value younger than `ms` is held, then every `ms` while the tab is visible. On `BLOCK_TIME_MS` it runs on the block clock. Several calls run at the shortest period, and each stop ends its own.

  Its other options:
  - `argKey` puts the argument in the key, and each argument's value is kept apart.
  - `invalidatedBy` reads it again after a transaction once it has been asked for, a failed read included, and while a page keeps it fresh, even after a `forget()`.
  - `forget()` (from the store's `clear`) empties it, for every argument, and ends that.
  - `dropOnFailure` leaves `current` null after a failed read, for a value that is acted on (governance's user state: votes are sized from it).
  - `retry` is off by default: whoever asks reads again, and a store that reads in sequence (`troves`, `governance`) must not see one step read alone.

  Check a new store by counting requests in a built page: a unit test did not show the double read an effect once caused.

- **A `source`:** a value read for a component's inputs, made while the component initialises and gone with it. `source` is tracked as a `$derived` is, and returns null (nothing to read: the value is null) or `{ key, read }`.
  - **Keys:** the same key again reads nothing, however the objects it was worked out from were rebuilt, and every value with that key shares one read. A key it comes back to shows its value at once while it is read again.
  - **`refresh()`** follows inputs that changed in the same flush before it reads, and a read waiting for typing to stop (`debounce`) answers it.
  - **`invalidatedBy`** reads it again for as long as the component lives.
  - **`retry`** is on by default, since nothing else would read it again.
  - **`forgetUnshown`** drops a value once nothing shows it, for what was typed in or quoted (fees, previews, quotes, a pasted delegate, a trove's latest debt). Balances and positions stay, bounded by what a session looks at.
  - **`keepWhileLoading`** shows the last value while a new key loads.
  - **No structural sharing:** its results are never swapped for an earlier equal object, because `MatchedQuote` tells a quote it set aside from a fresh one by identity. A value asked for keeps its object when an equal one lands, so a poll that brings nothing new re-renders nothing.
  - **`refreshEveryBlock(a, b)`**, called while the component initialises, reads them again once a block for its life.

## The rules

- **Join or replace.** A read in progress answers an ask only when it began at the current invalidation count (after the latest transaction landed) and for an input with the same fields; any other is cancelled and read again, so only the newest is applied. query-core's `cancelRefetch` would join instead whenever no value is held. A replaced read is marked at once, so its failure (the cancel settles later) is neither logged nor counted. A caller that awaits `refresh()` and then reads `current` and `error` gets a read never older than its ask: `readBranchFigures` shares one multicall among `safetyMode`, `stats` and `pools` that way.
- **One failure flag.** `error` is the failure of the latest read that settled, kept while the next one runs (a polled value's alert doesn't flicker), null once one lands and for another key. A run of failures is logged once (`Failed to <label>:`), and something thrown that is not an Error becomes `Failed to <label>`.
- **Retry** at `retryDelay` (5, 15, 45 s, then every minute) while the tab is visible, until a read lands or the key changes; `forget()` stops it.
- **Keys name the question.**
  - **Read for something:** a value asked for that is read for something (an account) puts it in the key with `argKey`, so a read that lands for an account the wallet has left is never shown as the new one's.
  - **Without `argKey`:** one key is asked changing questions (`troves`' check for the rows the subgraph listed), and its input decides whether a read in progress answers.
  - **A source's keys** are prefixed `['derived', ...]`.
  - **A value read for an argument** keeps each argument's value under its key plus `{ arg }`, which no store's key holds, so `forget()` takes only its own arguments, never another store's value whose key begins with the same element.

## Tests

- `tests/unit/query/` holds the layer's tests: `web3Query.key` and `web3Query.source` for the two shapes, `web3Query` for the rules, and the clock's and invalidation's own.
- `tests/setup.ts` removes the source queries' values after each test. It leaves the stores' values, since a store's observer would be left on a query no longer in the cache.
- A test that replaces a timer mocks the file behind the index (`#lib/query/blockClock.svelte.js`, `#lib/query/invalidation.js`), or `#lib/utils/poll.js`. The index's re-export then serves the mock too, so the mock lists every name the stores and models that test loads use.
- query-core notifies an observer synchronously, so a value lands with the read's promise.

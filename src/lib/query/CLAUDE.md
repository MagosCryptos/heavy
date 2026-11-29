# Web3Query (`src/lib/query/`)

How the app reads the chain, the subgraph and the APIs, and keeps what it read. Everything outside this directory imports it from `index.ts` (`#lib/query/index.js`), and `tests/unit/architecture/queryEntry.test.ts` fails on an import past it; tests may reach the files behind it. The index exports `Web3Query`, `Web3Resource`, the block clock (`everyBlock`, `refreshEveryBlock`) and invalidation (`DataTag`, `DATA_TAGS`, `invalidate`, `onInvalidate`), and nothing of the cache or the core. The layer imports only `utils` (`timing.ts`, `poll.ts`) and sits right above it in the layers table, so a reader in `internals/` can hold a Web3Query too (`internals/troves/branchFigures.ts`).

Two kinds of value, by who owns it:

- `web3Query.svelte.ts` - **`Web3Query<T, A>`, a store's value:** asked for under a key, shared by everything that asks for that key, kept for the life of the page
- `web3Resource.svelte.ts` - **`Web3Resource<T>`, a component's value:** read for the component's inputs, made while the component initialises and gone with it
- `core.svelte.ts` - `QueryCore<T>`, the rules both share (below), and the `$state` both show: `current`, `loading`, `error`, `updatedAt`. Not exported from the index
- `cache.ts` - the one `QueryClient` (`@tanstack/query-core`), which keeps each value by key and shares a read in progress, and reads nothing on its own (every query is disabled, never retried, never collected); `hashKey` (bigints in keys). Only the core, `Web3Query` and the tests use it
- `blockClock.svelte.ts` - `everyBlock(tick)`, the one beat (`BLOCK_TIME_MS`) that everything read once a block shares, so their reads go out together and viem batches them; `refreshEveryBlock(...values)` for a component
- `invalidation.ts` - `DataTag`, `invalidate` (txContext, after a flow), `onInvalidate`, and the count `invalidate` raises before it runs the refreshes

## Web3Query

Made once, as a store's field, given `label`, `key` and `read`. It reads nothing until asked:

- `refresh()` reads now, or joins a read in progress;
- `readFor(account)` reads that account's value, which `current` shows from then on;
- `refreshEvery(ms)` reads now unless a value younger than `ms` is held, then every `ms` while the tab is visible. On `BLOCK_TIME_MS` it runs on the block clock. Several calls run at the shortest period, and each stop ends its own.

Its other options:

- `argKey` puts the argument in the key, as its last element (`{ arg }`), which no store's key holds; each argument's value is kept apart. Without it, one key is asked changing questions (`troves`' check for the rows the subgraph listed), and its input decides whether a read in progress answers.
- `invalidatedBy` reads it again after a transaction once it has been asked for, a failed read included, and while a page keeps it fresh, even after a `forget()`.
- `forget()` (from the store's `clear`) empties it, for every argument, and only its own: never another store's value whose key begins with the same element.
- `dropOnFailure` leaves `current` null after a failed read, for a value that is acted on (governance's user state: votes are sized from it).
- `retry` is off by default: whoever asks reads again, and a store that reads in sequence (`troves`, `governance`) must not see one step read alone.

An equal value read again keeps the object already held, so a poll that brings nothing new re-renders nothing. Check a new store by counting requests in a built page: a unit test did not show the double read an effect once caused.

## Web3Resource

Made while a component initialises, given `label` and `source`. `source` is tracked as a `$derived` is, and returns null (nothing to read: the value is null) or `{ key, read }`.

- **Keys:** the same key again reads nothing, however the objects it was worked out from were rebuilt, and every resource with that key shares one read. A key it comes back to shows its value at once while it is read again. Its keys are prefixed `['resource', ...]`.
- **`refresh()`** follows inputs that changed in the same flush before it reads, and a read waiting for typing to stop (`debounce`) answers it.
- **`invalidatedBy`** reads it again for as long as the component lives.
- **Retry:** it always retries, since nothing else would read it again.
- **`forgetUnshown`** drops a value once nothing shows it, for what was typed in or quoted (fees, previews, quotes, a pasted delegate, a trove's latest debt). Balances and positions stay, bounded by what a session looks at.
- **`keepWhileLoading`** shows the last value while a new key loads.
- **No structural sharing:** its value is the object its read returned, never an earlier equal one, because `MatchedQuote` tells a quote it set aside from a fresh one by identity.
- **`refreshEveryBlock(a, b)`**, called while the component initialises, reads them again once a block for its life.

## The rules (core)

- **Join or replace.** A read in progress answers an ask only when it began at the current invalidation count (after the latest transaction landed) and for an input with the same fields; any other is cancelled and read again, so only the newest is applied. query-core's `cancelRefetch` would join instead whenever no value is held. A replaced read is marked at once, so its failure (the cancel settles later) is neither logged nor counted. A caller that awaits `refresh()` and then reads `current` and `error` gets a read never older than its ask: `readBranchFigures` shares one multicall among `safetyMode`, `stats` and `pools` that way.
- **A deadline.** A read that hasn't settled in `READ_TIMEOUT_MS` (two minutes: a dozen requests in turn, each with `NETWORK_TIMEOUT_MS`) has failed, so one that never settles can't hold every ask, and every poll, that joins it.
- **One failure flag.** `error` is the failure of the latest read that settled, kept while the next one runs (a polled value's alert doesn't flicker), null once one lands and for another key. A run of failures is logged once (`Failed to <label>:`), and something thrown that is not an Error becomes `Failed to <label>`.
- **Retry** at `retryDelay` (5, 15, 45 s, then every minute) while the tab is visible, until a read lands or the key changes; `forget()` stops it.
- **query-core never reads on its own:** every observer is disabled (`enabled: false`, on the client and on each observer), and the timers are poll's.

## Tests

- `tests/unit/query/` holds the layer's tests: `web3Query` and `web3Resource` for the two kinds, `core` for the rules both share (the replaced read, the deadline), and the clock's and invalidation's own.
- `tests/setup.ts` removes the resources' values (`['resource']`) after each test. It leaves the stores' values, since a store's observer would be left on a query no longer in the cache.
- A test that replaces a timer mocks the file behind the index (`#lib/query/blockClock.svelte.js`, `#lib/query/invalidation.js`), or `#lib/utils/poll.js`. The index's re-export then serves the mock too, so the mock lists every name the stores and models that test loads use.
- query-core notifies an observer synchronously, so a value lands with the read's promise.

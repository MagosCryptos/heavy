# Web3Query (`src/lib/query/`)

How the app reads the chain, the subgraph and the APIs, and keeps what it read. Everything outside this directory imports it from `index.ts` (`#lib/query/index.js`), and `tests/unit/architecture/queryEntry.test.ts` fails on an import past it (tests may reach the files behind it), and on a `Web3Query` made anywhere but `stores/` and `internals/`: one never lets go of its observer or its invalidation, so made in a model or a component it would outlive it without a sound. The index exports `Web3Query`, `Web3Resource`, `Web3Sequence`, `Web3Subscription`, the block clock (`everyBlock`, `refreshEveryBlock`) and invalidation (`DataTag`, `DATA_TAGS`, `invalidate`, `onInvalidate`), and nothing of the cache or the core. The layer imports only `utils` (`timing.ts`) and sits right above it in the layers table, so a reader in `internals/` can hold a Web3Query too (`internals/troves/branchFigures.ts`). What the RPC pushes is here too: a `Web3Subscription` (the chain head, `stores/sources/chainHead.svelte.ts`).

Two kinds of value, by who owns it:

- `web3Query.svelte.ts` - **`Web3Query<T, A>`, a store's value:** asked for under a key, shared by everything that asks for that key, kept for the life of the page
- `web3Resource.svelte.ts` - **`Web3Resource<T>`, a component's value:** read for the component's inputs, made while the component initialises and gone with it
- `sequence.svelte.ts` - **`Web3Sequence`, a store's reads in turn:** where a later read is asked with what an earlier one brought (below)
- `subscription.svelte.ts` - **`Web3Subscription<T>`, a pushed value:** what a subscription's source pushes, kept while it is up (below)
- `core.svelte.ts` - `QueryCore<T>`, the rules both share (below), and the `$state` both show: `current`, `loading`, `error`, `updatedAt`. Not exported from the index
- `cache.ts` - the one `QueryClient` (`@tanstack/query-core`), which keeps each value by key and shares a read in progress, and reads nothing on its own (every query is disabled, never retried, never collected); `hashKey`, the key's identity in the cache: each type has text of its own (a bigint `5n`, never the string `'5n'`; `NaN`, the infinities and an `undefined` in a list as tokens, not `null`), a plain object's properties count in order of name and an undefined one as absent, and a key holding anything but strings, numbers, bigints, booleans, null, and lists and plain objects of them throws (a Date, a Map, a Set, a function, a class: as JSON every Map was `{}`). Only the core, `Web3Query` and the tests use it
- `poll.ts` - `poll(tick, ms)`, the layer's timer: a tick that falls while the tab is hidden is skipped, and comes as it shows again. Not exported: every timer that reads is the layer's
- `blockClock.svelte.ts` - `everyBlock(tick)`, the one beat (`BLOCK_TIME_MS`) that everything read once a block shares, so their reads go out together and viem batches them; `refreshEveryBlock(...values)` for a component
- `invalidation.ts` - `DataTag`, `invalidate` (txContext, after a flow; `waitingTransactions`, every tag, once the account's waiting transactions have landed), `onInvalidate`, and the count `invalidate` raises before it runs the refreshes

## Web3Query

Made once, as a store's field, given `label`, `key` and `read`. It reads nothing until asked. An ask is in one of two regimes, each in two forms: a command starts the read and returns nothing (a failure shows on `error`, never as a rejection), a value waits for what the read brings.

|                                                                  | Command (returns nothing) | Value (`Promise<T>`) |
| ---------------------------------------------------------------- | ------------------------- | -------------------- |
| **Fresh**: reflects every transaction that landed before the ask | `refresh()`               | `freshValue()`       |
| **Loaded**: the value held, read only if there is none           | `ensureLoaded()`          | `loadedValue()`      |

- **Fresh** reads now, or joins a read in progress that began after the latest transaction landed (for the same argument). `freshValue()` resolves with what the read that answers it brings: if that read is replaced (a transaction landed, and someone asked after it), the read that replaced it answers instead, so a caller is never handed what was held before. It rejects with the read's failure, when the value is forgotten while it waits (an account switch), and, on a key asked changing questions, when it is asked something else meanwhile. `readBranchFigures` is `figures.freshValue()`, one multicall shared by `safetyMode`, `stats` and `pools`.
- **Loaded** reads unless a value is held (null included), for a page that shows a value nobody else may have read: a read in progress is joined, and `ensureLoaded()` leaves a failure to a `retry` set for it (whose schedule it keeps). `loadedValue()` hands back the value held, however old, or waits as `freshValue()` does (the safety read's prices, `prices.loadedPrices()`).
- **The argument:** a value read for something (an account, a list) takes it in each ask (`refresh(account)`, `freshValue(account)`), and `current` shows that one's value from then on. One read for nothing takes none.
- `keepFresh(ms)` reads now unless a value younger than `ms` is held, then every `ms` while the tab is visible, for the argument last asked. On `BLOCK_TIME_MS` it runs on the block clock. Several calls run at the shortest period, and each stop ends its own.
- All are untracked, so an effect that asks runs once, not again as a read lands or fails.
- A store's own methods follow the same words (`troves.refresh(b)`, `positions.keepFresh()`, `protocolStats.ensureLoaded()`, `prices.loadedPrices()`, `governance.freshState()`): a command unless a caller needs the value.

`read(previous, arg, { signal })`: the signal is aborted when the read is replaced, forgotten or past its deadline.

Its other options:

- `argKey` puts the argument in the key, as its last element (`{ arg }`), which no store's key holds; each argument's value is kept apart. Without it, one key is asked changing questions (`troves`' check for the rows the subgraph listed), and its input decides whether a read in progress answers.
- `invalidatedBy` reads it again after a transaction once it has been asked for, a failed read included, and while a page keeps it fresh, even after a `forget()`.
- `forget()` (from the store's `clear`) empties it, for every argument, and only its own: never another store's value whose key begins with the same element. It ends the key's run of failures too, so the next is logged and a retry starts at its first delay, a read it dropped fails unlogged, and a `freshValue()` waiting on it rejects.
- `dropOnFailure` leaves `current` null after a failed read, for a value that is acted on (governance's user state: votes are sized from it; the wallet's ETH balance: the borrow and multiply pages check gas against it).
- `retry` is off by default: whoever asks reads again, and a store that reads in sequence (`troves`, `governance`) must not see one step read alone.

An equal value read again keeps the object already held, so a poll that brings nothing new re-renders nothing. Check a new store by counting requests in a built page: a unit test did not show the double read an effect once caused.

## Web3Resource

Made while a component initialises, given `label` and `source`. `source` is tracked as a `$derived` is, and returns null (nothing to read: the value is null) or `{ key, read }`. `read(previous, { signal })`: `previous` is what its key last held, null before the first read and never another key's (not the value `keepWhileLoading` shows: the account page's loans read the figures again from the listing they hold); the signal is aborted as a Web3Query's is and also once nothing shows its key.

- **Keys:** the same key again reads nothing, however the objects it was worked out from were rebuilt, and every resource with that key shares one read. A key it comes back to shows its value at once while it is read again. Its keys are prefixed `['resource', ...]`.
- **`refresh()`** returns nothing, as a store value's does. It follows inputs that changed in the same flush before it reads, and a read waiting for typing to stop (`debounce`) answers it. A resource has no value form yet.
- **`invalidatedBy`** reads it again for as long as the component lives.
- **`quoteBound`**: its value is the terms a quote-bound step is built from (`MatchedQuote`'s swap quote, the redeem page's simulation, a shut-down branch's redeemable troves). When such a step reverts in its simulation, txContext invalidates `quotes`, and the value is dropped at once (the core's `drop()`: `resetQuery`, as `forget()` empties a key, and the value kept from the previous key too) and read again, where `invalidatedBy` keeps a value until the new one lands. A read waiting for typing to stop reads on its own.
- **Retry:** it always retries, since nothing else would read it again.
- **`forgetUnshown`** drops a value once nothing shows it, for what was typed in or quoted (fees, previews, quotes, a pasted delegate, a trove's latest debt, the claimable bribes). Balances and positions stay, bounded by what a session looks at.
- **A key shared** by two resources is one value: they must read it the same way, so the key and the read come from one function, and `forgetUnshown` acts on that value, so the last of them to leave decides. The one shared today is `delegateFigures(branch, address)` (`models/loan/`, the address lowercased in key and read), read by `rateChange.svelte.ts`, kept, and by `DelegateModal` for a pasted address, forgotten. `tests/unit/architecture/resourceKeys.test.ts` fails on a key name written in two files (outside `stores/`, `internals/` and `query/`), in the forms `key: ['name'`, `walletQuery('name'` and `forAccount('name'`.
- **`keepWhileLoading`** shows the last value while a new key loads.
- **No structural sharing:** its value is the object its read returned, never an earlier equal one. Its reason, `MatchedQuote`'s identity check of a quote it set aside, went with `quoteBound`; whether to share as a `Web3Query` does is open (`.claude/plans/open-work.md`).
- **`refreshEveryBlock(a, b)`**, called while the component initialises, reads them again once a block for its life.

## Web3Sequence

A store's reads in turn, where a later one is asked with what an earlier one brought: `troves.refresh` (the listing, then the check for loans it lacks), `governance.refresh` (the initiatives, then their states and vote totals, then the user state) and `rpcHealth`'s check. Each `Web3Query` shows the read it was last asked for, so a run a newer one has overtaken must ask nothing more: asked last, it would win. Made as a store's field; the store writes no check.

- `run(async (step) => …)` starts the latest run and overtakes the one in progress. Every await in it goes through `step(work)`, which hands back what the work brought, or throws its failure, while the run is the latest, and once it is not never settles: nothing after it runs, not a catch, not a finally. An await that skips `step` would resume an overtaken run. The work is a value form (`step(this.#listing.freshValue(borrower))`), whose value the next step asks with; a step that may fail without ending the run catches inside it (`.catch(() => this.initiatives)`: what is shown stands in).
- `run` resolves once the latest run has ended, so a caller that awaits it (the `stake` invalidation) sees a run that began no earlier than its own, as `freshValue()` does; it rejects with what the latest run threw. A store's public refresh starts the run and returns nothing.
- `stop()` (from the store's `clear`) ends the run in progress without starting another, and lets its caller go at once.
- `running` is true while the latest run is (`troves.loading`, `rpcHealth.loading`); an overtaken run's end doesn't touch it.

## Web3Subscription

A value its source pushes rather than the app reads: the chain head (`newHeads` over the RPC's WebSocket). Made as a store's field, given `label`, `silenceMs` and `open(push, fail)`, which opens the subscription and returns its close; `start()` (the root layout) subscribes until the stop it returns.

- `current` is the latest value pushed: null before the first, while the subscription is down, and once stopped.
- A failure (`fail`), or `silenceMs` with nothing pushed (checked on the block clock's beat: a browser's WebSocket can't tell a dead connection from a quiet one), closes it, hides the value and opens it again at `retryDelay` while the tab is visible. A run of failures is logged once, `Failed to <label>:`, and a value pushed ends it.
- What an opening it gave up on still calls is dropped, and one that fails as it opens is closed at once.

## The rules (core)

- **Join or replace.** A read in progress answers an ask only when it began at the current invalidation count (after the latest transaction landed) and for an input with the same fields; any other is cancelled and read again, so only the newest is applied. Whether to read again after the cancel is decided by key, not by the target object: a resource's source that ran again meanwhile made a new one for the same key. query-core's `cancelRefetch` would join instead whenever no value is held. A replaced read is marked at once, so its failure (the cancel settles later) is neither logged nor counted.
- **An answer.** Whoever waits on a read (a value form, a transaction's refresh) waits on its answer, which a read that replaces it for the same question passes on: the wait ends when the replacement lands, never with the state from before the cancel (query-core hands a joined fetch the reverted state). Two asks that replace the same read (a transaction's refreshes all ask in one turn) wait on one answer: the second joins the read the first began, and takes its answer. One replaced for another question answers its askers with a rejection instead. query-core starts a fetch's read as the fetch begins, which is what lets the core note the answer on the read's record before anyone else can ask.
- **A deadline.** A read that hasn't settled in `READ_TIMEOUT_MS` (two minutes: a dozen requests in turn, each with `NETWORK_TIMEOUT_MS`) has failed, so one that never settles can't hold every ask, and every poll, that joins it.
- **A signal.** Each read is handed one (`ReadContext`), aborted at the deadline and when query-core cancels the read (replaced, forgotten). It is tied to query-core's own only once the read takes it: taking it tells query-core the read can stop, and query-core then cancels it, too, once its key loses its last observer. A read that never takes it keeps going when its key is left, and lands under it. What a read query-core stopped throws is no failure of the key.
- **One failure flag.** `error` is the failure of the latest read that settled, kept while the next one runs (a polled value's alert doesn't flicker), null once one lands and for another key: a key turned to shows its own state at once, value and failure, which the core reads itself (query-core tells an observer nothing when the key before had the same result, as two keys never read do). A run of failures is logged once (`Failed to <label>:`), and something thrown that is not an Error becomes `Failed to <label>`.
- **Retry** at `retryDelay` (5, 15, 45 s, then every minute) while the tab is visible, until a read lands or the key changes; `forget()` stops it. It too goes by key: a source that runs again with the same key (the loan, a new object each block) keeps it.
- **query-core never reads on its own:** every observer is disabled (`enabled: false`, on the client and on each observer), and the timers are poll's.
- **Why query-core at all:** every fetch policy of it is off or replaced, and the core keeps its own record of each key's reads beside its cache. It still gives the keyed cache, the sharing of a read in progress and the observers, and its traps are pinned by tests. The next time it needs a workaround, raise replacing it with a Map inside the core with the user (`docs/decisions.md`).

## Tests

- `tests/unit/query/` holds the layer's tests: `web3Query` and `web3Resource` for the two kinds, `sequence` for `Web3Sequence`, `subscription` for `Web3Subscription`, `poll` for the timer, `core` for the rules both share (the replaced read, the signal, the deadline), `cache` for `hashKey`, and the clock's and invalidation's own.
- `tests/setup.ts` removes the resources' values (`['resource']`) after each test. It leaves the stores' values, since a store's observer would be left on a query no longer in the cache.
- A test waits for what a command started with `settled()` (`tests/mocks/settled.ts`), under fake timers or real ones, as the page that calls it doesn't wait either; a layer test that needs the value asks with `freshValue()`.
- A test that replaces part of the layer (the clock's beat, or a spy on `invalidate`) mocks the file behind the index (`#lib/query/blockClock.svelte.js`, `#lib/query/invalidation.js`), or `#lib/query/poll.js` for the timers. The index's re-export then serves the mock too, so the mock lists every name the stores and models that test loads use, or spreads `importOriginal` and replaces one (`waitingTransactions-store.test.ts`).
- query-core notifies an observer synchronously, so a value lands with the read's promise.

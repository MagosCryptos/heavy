# Spike: is `utils/reactive/` a half-done `@tanstack/svelte-query`?

Branch `spike/reactive-vs-svelte-query`, 2026-11-29, `@tanstack/svelte-query` 6.4.3 on `@tanstack/query-core` 5.108.1.

The adapter and the tests this page names were removed, with the `@tanstack/svelte-query` dependency, once Web3Query (`web3-query.md`) took the layer's place; they are in history at 7b72b36.

## Answer

No. Half of it is already TanStack: `CachedResource` is an adapter over query-core's `QueryObserver`, which is what svelte-query's `createQuery` is too. The other half, `DerivedResource`, keeps a stricter contract than svelte-query offers. Put on svelte-query in all 25 of its places, it took seven pieces of glue to pass the app's tests. That came to 133 lines of code against `DerivedResource`'s own 120, plus 1.8 KB gzipped. Two of its own tests still fail and can't pass on `createQuery`. Recommendation: don't adopt svelte-query.

## What `reactive/` is

| File                        | Lines | Role                                                                                                      | TanStack equivalent                                                                                                                                                                                                                   |
| --------------------------- | ----- | --------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `cachedResource.svelte.ts`  | 320   | A store's value: a `QueryObserver` turned into `$state` fields, plus `fetch(arg)`, `start(ms)`, `clear()` | It _is_ query-core. svelte-query would replace only `#apply`, about 25 lines                                                                                                                                                          |
| `derivedResource.svelte.ts` | 208   | A value loaded from reactive inputs: debounce, stale-response guard, retry after a failure                | `createQuery` with reactive options, with gaps (below)                                                                                                                                                                                |
| `invalidation.ts`           | 83    | Tags a flow names, refreshes registered against them, a count of invalidations                            | `invalidateQueries`, which reaches only queries, and not disabled ones                                                                                                                                                                |
| `poll.ts`                   | 33    | An interval that skips a hidden tab                                                                       | `refetchInterval` with `focusManager`. Six of its ten users poll a resource's `refresh()`. The other four aren't resources: txContext's waiting-transaction check, the governance clock, rpcHealth, and the troves store's own loader |
| `sequenceGuard.ts`          | 24    | Latest-wins token                                                                                         | Per-key cancellation; three hand-written loaders (troves, governance, rpcHealth) use it                                                                                                                                               |

There are 24 `new CachedResource` and 25 `new DerivedResource` (plus 4 through `walletResource`).

## The experiment

`src/lib/utils/reactive/spike/derivedQuery.svelte.ts` is `DerivedResource`'s public shape on `createQuery`. Each closure the source returns gets a number, and that number is the query key. A real port would key by values.

1. **Its own tests.** `tests/unit/utils/reactive/spike/derivedQuery.svelte.test.ts` is a copy of `DerivedResource`'s tests with the import changed. The first version passed 29 of 35. Two failures were the stale read below, one was my per-input failure count, and one was a test harness fake that query-core doesn't see. The last two were the leak. The copy now passes 33, and the two leak tests are `it.fails`.
2. **The whole app.** The swap: `derivedResource.svelte.ts` re-exports the adapter instead of its class. The first run failed 79 of 3,370 tests. The glue brought that down to 3: `DerivedResource`'s own two leak tests, and its hidden-tab test, which fakes only `document.hidden`.
3. **Each piece of glue checked.** Each one was taken out alone and the whole suite run again, with the swap on. The number is the tests that then fail beyond those 3:

| Glue                                    | Why                                                                                                                                                | Extra failures                                                                                                                                |
| --------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------- |
| Read the source first in an `$effect`   | `createQuery` reads its options as it is constructed. `LoanScreen`'s resources are field initialisers that read a field its constructor sets later | 68 (`/loan` layout, `LoanScreen`)                                                                                                             |
| Cancel, then refetch, to replace a read | When no value is held, query-core joins a read it was told to replace, so the read from before the transaction lands                               | 7 (redemption simulator)                                                                                                                      |
| Count a debounce as loading             | svelte-query has no debounce. The adapter keeps one, as `DerivedResource` does                                                                     | 4 (MatchedQuote, simulator)                                                                                                                   |
| Mark a replaced read stale at once      | The cancel is asynchronous. The old read's failure landed first                                                                                    | 2                                                                                                                                             |
| Keep a failure through a reload         | query-core resets a query that holds no value to `pending`, with no error, when it reads it again                                                  | 1 (the account page's alert)                                                                                                                  |
| `structuralSharing: false`              | An equal result keeps the old object. MatchedQuote tells a fresh quote from a moved one by identity                                                | 1                                                                                                                                             |
| No value while there is nothing to load | `keepPreviousData` keeps a value through `enabled: false`                                                                                          | 1 (upfront fee)                                                                                                                               |
| `notifyOnChangeProps: 'all'`            | The stale read below                                                                                                                               | 0 here. The adapter's getters track no result property, which turns tracking off. A port that reads the result at its call sites would hit it |

One more candidate, "no previous-inputs value once these failed", was taken out: no test needs it.

## What svelte-query does, on its own

Each item is pinned by a test that passes on what the library does, in `tests/unit/utils/reactive/spike/svelteQueryFindings.svelte.test.ts`.

- **Outside a component it never unsubscribes.** Its only cleanup is `onDestroy`, which throws outside a component, and it swallows the throw. Its effects return no cleanup on their first run. Under `$effect.root`, the observer and its timers outlive the root. That is how every model test here runs, and how a store would have to. The leaked observers keep polling into later tests. In a component, it does clean up (`QueryHost.svelte`). A grep finds every model in the app built during component init, so the running app would not leak.
- **Stale reads.** query-core notifies an observer only when a property it has read changes. svelte-query copies the result into `$state` only on a notification. A property read for the first time after it changed shows its old value until something already read changes. That suits a template, which reads everything on its first render. It doesn't suit a value read imperatively, as flows read the stores.
- **A failed query being read again has no error** if it never held a value. `CachedResource.lastFailure` exists for this, and the adapter needed the same.
- **`invalidateQueries` joins a read in progress when the query holds no value**, and skips disabled queries. This is why `invalidation.ts` counts invalidations, and why `CachedResource` checks whether a read began before the latest one.
- **Structural sharing is on by default.** An equal result keeps the old object.
- **It pins query-core exactly** (6.4.3 pins 5.108.0). Without the `overrides` entry in `package.json`, a second copy of query-core installed beside the app's.

## What adopting it would and wouldn't bring

- **Would:**
  - One cache shared by value keys: two components reading the same balance would read it once. Not measured; the loan tabs mount one at a time.
  - The TanStack devtools.
- **Wouldn't:**
  - debounce
  - the retry policy (5, 15, 45 s, then every minute, with the failure shown meanwhile; query-core's `retry` hides the failure until the retries run out)
  - invalidation of what isn't a query
  - `CachedResource`'s semantics: `fetch(arg)` join-or-replace, `argKey`, several `start`s at the shortest interval, read-on-demand through a disabled observer, `dropOnFailure`, `lastFailure`
- **`CachedResource` was not prototyped** on `createQuery`. The bridge is the only part it would replace, and stores would bring both hazards: `$effect.root` at module scope, and imperative reads.

## If something should change

The cheap move, if a shared cache by value is ever wanted, is `DerivedResource` on query-core's `QueryObserver` directly, as `CachedResource` already does. That keeps the observer handle, so cleanup under `$effect.root` works, and it skips svelte-query's tracked-property layer. Nothing found here asks for it.

## Reproducing

- `bunx vitest run tests/unit/utils/reactive/spike` runs the adapter's run of `DerivedResource`'s tests, and the findings.
- For the swap, replace everything from `type Load<T>` to the end of `src/lib/utils/reactive/derivedResource.svelte.ts` with `export { DerivedResource } from './spike/derivedQuery.svelte.js';`, drop the imports that leaves unused, and run `bun run test:run`.
- Bundle: concatenated JS in `build/_app/immutable` was 3,754,060 bytes (1,060,643 gzipped). With the swap it was 3,757,036 (1,062,453).

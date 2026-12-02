# TanStack Query: findings

What this file is: the answers to the eleven questions put to the `tanstack` group, each with its evidence, then corrections to the earlier survey, then what TanStack does that no question asked about.

## Versions and how the evidence was made

- `@tanstack/query-core` **5.108.4** (the app's `node_modules` holds the same). It is also npm's `latest` today (2026-12-02; published 2026-11-23).
- `@tanstack/svelte-query` **6.4.7**, npm's `latest`; it depends on `@tanstack/query-core` 5.108.4 exactly and has `svelte ^5.25.0` as a peer. Probed with svelte 5.59.2.
- Source read from `github.com/TanStack/query` at tag `@tanstack/query-core@5.108.4` = `@tanstack/svelte-query@6.4.7` = commit `b76051a`. Paths below are relative to `packages/query-core/src/` unless they start with `svelte-query/`.
- Newer than the pin: nothing released. The repository's `main` (`e7916a9`, 2026-11-28) differs from the tag, within `query-core/src` and `svelte-query/src`, in one file: `queriesObserver.ts` (#12598, a `throwOnError` notification fix for `QueriesObserver`). Nothing answered here changed.
- Probes: `probes/p01` … `p10`, run by `bun run probes` (10 probes, 0 failed). Their whole output as last run is in `OUTPUT.txt`. They use `@sinonjs/fake-timers` 15.5.0 and a `queryFn` whose calls the probe settles by hand; no network.
- One thing the probes had to do first, which a library user running query-core headless would also meet: under bun or node, query-core takes the process for a server (`utils.ts:116` `export const isServer = typeof window === 'undefined' || 'Deno' in globalThis`), and a server gets no refetch interval and no stale timer (`queryObserver.ts:503`), 0 retries (`retryer.ts:251`) and `gcTime: Infinity` (`removable.ts:46`). `probes/lib.mjs` calls `environmentManager.setIsServer(() => false)`. RAN: without it the first run of the interval probe scheduled 0 timers.

Marks: **RAN** (probe and its lines), **SOURCE** (file:line and a quote), **DOCS**, **UNVERIFIED**.

---

## 1. R5: a fetch is in flight, a transaction is mined, the app calls `invalidateQueries`

**The rule that decides.** One `if` in `Query.fetch` decides for every trigger. A fetch that finds another in flight cancels it and starts anew only when **both** hold: the caller passed `cancelRefetch: true`, **and the query already holds data**. Otherwise it returns the promise of the fetch in flight.

- SOURCE `query.ts:720-727`:
  ```ts
  if (this.state.data !== undefined && fetchOptions?.cancelRefetch) {
    this.cancel({ silent: true })
  } else if (this.#retryer && this.#fetchPromise) {
  ```
  followed by `return this.#fetchPromise` (line 727).

**Who passes `cancelRefetch: true`.** Only the calls a program makes by name; every automatic trigger and every imperative read joins.

| Trigger, with a fetch already in flight on an observed query that holds data | Outcome (RAN `p01` D)       | Why (SOURCE)                                                               |
| ---------------------------------------------------------------------------- | --------------------------- | -------------------------------------------------------------------------- |
| `invalidateQueries()`                                                        | cancels, starts a new fetch | passes its options to `refetchQueries`, `queryClient.ts:507`               |
| `refetchQueries()`                                                           | cancels, starts a new fetch | `queryClient.ts:546` `cancelRefetch: options.cancelRefetch ?? true`        |
| `observer.refetch()`                                                         | cancels, starts a new fetch | `queryObserver.ts:475` `cancelRefetch: fetchOptions.cancelRefetch ?? true` |
| any of the three with `{ cancelRefetch: false }`                             | joins                       |                                                                            |
| `invalidateQueries({ refetchType: 'none' })`                                 | no fetch at all             | `queryClient.ts:504`                                                       |
| `refetchInterval` tick                                                       | joins                       | `queryObserver.ts:557` `this.#executeFetch()` with no options              |
| window refocus, reconnect                                                    | joins                       | `query.ts:592`, `:606` `observer?.refetch({ cancelRefetch: false })`       |
| a new observer mounting (stale, or `refetchOnMount: 'always'`)               | joins                       | `queryObserver.ts:118` `this.#executeFetch()`                              |
| `client.query({ staleTime: 0 })`, `client.fetchQuery(...)`                   | joins                       | `queryClient.ts:630` `query.fetch(defaultedOptions)`, no fetch options     |

RAN `p01` D, lines:

```
invalidateQueries()                                  -> CANCELS call 2 and starts call 3; call 2 aborted=true
invalidateQueries({}, { cancelRefetch: false })      -> JOINS call 2 (no new call); call 2 aborted=false
refetchInterval tick (10 s)                          -> JOINS call 2 (no new call); call 2 aborted=false
a second observer mounts (refetchOnMount 'always')   -> JOINS call 2 (no new call); call 2 aborted=false
client.query({ staleTime: 0 })                       -> JOINS call 2 (no new call); call 2 aborted=false
```

**Observed query that holds data (the good case).** `invalidateQueries()` marks the query `isInvalidated`, cancels the fetch in flight and begins a new one. RAN `p01` A:

```
[queryFn ignores the signal] before: calls=2 data=v1 status=success fetchStatus=fetching isInvalidated=false
  after invalidateQueries: calls=3 (call 2 aborted=false) data=v1 status=success fetchStatus=fetching isInvalidated=true
  call 2 (pre-invalidation) resolves late: data=v1 status=success fetchStatus=fetching isInvalidated=true
  call 3 resolves: data=NEW-from-call-3 status=success fetchStatus=idle isInvalidated=false
[order swapped: call 3 lands first, then call 2] data=NEW-from-call-3 status=success fetchStatus=idle isInvalidated=false
```

**A `queryFn` that ignores the abort signal.** Its late result is discarded, in either order of arrival (lines above). The cancelled retryer has already rejected, and its `resolve` is guarded. SOURCE `retryer.ts:190-191`: `const resolve = (value: any) => { if (!isResolved()) {`.

**Unobserved query.** `invalidateQueries()` marks every matching query but refetches only the active ones (SOURCE `queryClient.ts:510` `type: filters?.refetchType ?? filters?.type ?? 'active'`), and never one that is disabled or static (`queryClient.ts:551` `.filter((query) => !query.isDisabled() && !query.isStatic())`). So a fetch in flight on an unobserved query is left alone. With `refetchType: 'all'` an unobserved query that holds data is cancelled and refetched like an observed one (RAN `p01` C, `[has data, refetchType 'all']`).

**Is there a path by which data fetched before `invalidateQueries` is held as fresh after it? Yes, six, all RAN.** The common cause: the query records that it was invalidated (`isInvalidated: true`), but records nothing about when a fetch began, and **any** fetch that lands clears the flag. SOURCE `query.ts:1083-1090` (`successState`): `isInvalidated: false,`. There is no counter and no comparison of a fetch's start with an invalidation.

1. **First load in flight on an observed query** (no data yet, so the data condition of the rule fails). The invalidation joins the old fetch; its result lands as fresh; nothing refetches; and the promise `invalidateQueries` returned settles on that old read. RAN `p01` B:
   ```
   [staleTime 60000] before: calls=1 data=undefined status=pending fetchStatus=fetching isInvalidated=false
     after invalidateQueries: calls=1 (call 1 aborted=false) data=undefined status=pending fetchStatus=fetching isInvalidated=true
     call 1 (pre-invalidation) resolves: calls=1 data=OLD-from-call-1 status=success fetchStatus=idle isInvalidated=false
     the promise invalidateQueries returned has settled=true (on the read that began before it)
     observer shows data=OLD-from-call-1 isStale=false isFetching=false
     30 s later: calls=1 (no refetch followed)
   ```
   With the default `staleTime: 0` the same happens; only `isStale` reads `true` (as it always does at 0), and still nothing refetches until a mount, a refocus or an interval tick (same probe, `[staleTime 0]`).
2. **Unobserved query with a fetch in flight** (a prefetch, or an observer that left mid-fetch with a `queryFn` that never read `signal`). Marked, not refetched; the old fetch lands and clears the mark; an observer that mounts within `staleTime` shows it and does not refetch. RAN `p01` C:
   ```
   [has data, refetchType default] before: calls=1 data=v1 status=success fetchStatus=fetching isInvalidated=false
     after invalidateQueries: calls=1 data=v1 status=success fetchStatus=fetching isInvalidated=true
     call 1 (pre-invalidation) resolves: data=OLD-from-call-1 status=success fetchStatus=idle isInvalidated=false
     an observer mounts (staleTime 60 s): calls=1 data=OLD-from-call-1 isStale=false isFetching=false
   ```
3. **Unobserved, never fetched, first fetch in flight, even with `refetchType: 'all'`**: such a query counts as disabled (SOURCE `query.ts:491` `return this.options.queryFn === skipToken || !this.isFetched()`). RAN `p01` C, `[no data, first fetch in flight, refetchType 'all']`: `calls=1 … isInvalidated=false` after the old call lands.
4. **`refetchType: 'none'`** with a fetch in flight. RAN `p01` E1: `call 2 (pre-invalidation) resolves: data=OLD-from-call-2 … isInvalidated=false | observer isStale=false`.
5. **`cancelRefetch: false`**. RAN `p01` E2, same end state.
6. **The only observer is disabled** (`enabled: false`) and its fetch was started by hand. RAN `p01` E3: `after invalidate: calls=1 … isInvalidated=true`, then `call 1 (pre-invalidation) resolves: data=OLD-from-call-1 … isInvalidated=false`.

A `staleTime: 'static'` observer is a seventh way to not refetch (RAN `p01` E4: `calls=1 … isInvalidated=true`), but there the option says so.

**Paths probed that do not leak** (RAN `p01` F): an invalidation while offline pauses a new fetch whose `queryFn` runs only once online (`F1`: `calls=1 … fetchStatus=paused`, then `calls=2 (call 2 began after the invalidation)`); a fetch in flight when the invalidation arrives offline is cancelled, its late result discarded, and the replacement runs once online (`F2`); a retry paused offline is replaced the same way (`F3`). An interval tick or a mount cannot join a pre-invalidation fetch on an observed query that holds data, because the invalidation has already cancelled that fetch; they join it only in cases 1, 4 and 5 above.

## 2. R2 and R3: what starts and stops fetching; period; hidden tab; a shared clock

- **Observers start and stop it.** A `QueryObserver` that nobody subscribed to builds the query in the cache and fetches nothing; the first subscriber starts the fetch and the timers; the last one leaving removes both. RAN `p02` A: `observer constructed, nobody subscribed, 30 s: calls=0; query in cache=true`, `first subscribe: calls=1`, `unsubscribed, 60 s later: calls=2 (the interval left with the observer)`. SOURCE `queryObserver.ts:113-124` (`onSubscribe`), `:166-171` (`destroy`).
- **The last observer leaving mid-fetch** cancels the fetch (and reverts the state) only if the `queryFn` read `context.signal`; otherwise the fetch runs on "so the result can be cached", with its retries stopped. SOURCE `query.ts:642-653`. RAN `p01` C: `[observer left mid-fetch, signal read] call 2 aborted=true … fetchStatus=idle` against `[observer left mid-fetch, signal not read] … fetchStatus=fetching`.
- **Unobserved on invalidation**: marked, not fetched, and fetched on the next mount whatever the `staleTime`. RAN `p02` B: `invalidated while unobserved: calls=1 isInvalidated=true`, `an observer mounts 5 s later (staleTime 60 s): calls=2 data=v1 isStale=true isFetching=true`.
- **`gcTime`**: an unobserved, idle query is removed after 5 minutes by default (`Infinity` on a server); `gcTime: 0` removes it on the next timer turn; a query keeps the longest `gcTime` any of its options named. RAN `p02` C: `unobserved for 5 min less 1 ms: in cache=true`, `unobserved for 5 min (default gcTime): in cache=false`, `gcTime 0, observer left: in cache=false`. SOURCE `removable.ts:44-47` `Math.max(this.gcTime || 0, newGcTime ?? (isServerEnvironment() ? Infinity : 5 * 60 * 1000))`. This is the analog of our "empty the key once nothing watches it".
- **`refetchInterval`** is a `setInterval` per observer; a tick fetches whatever the staleness, and joins a fetch in flight. **In a hidden tab the tick does not fetch by default**, though the timer keeps firing; `refetchIntervalInBackground: true` makes it fetch. SOURCE `queryObserver.ts:552-558`: `if (this.options.refetchIntervalInBackground || focusManager.isFocused()) { this.#executeFetch() }`. RAN `p02` D:
  ```
  refetchIntervalInBackground=false: fetches d#1@0s d#2@10s d#3@45s | of them while hidden (10-45 s): 0 | timers still scheduled while hidden: 3
  refetchIntervalInBackground=true: fetches d#1@0s d#2@10s d#3@20s d#4@30s d#5@40s d#6@45s | of them while hidden (10-45 s): 3 | timers still scheduled while hidden: 4
  ```
  (`@45s` is the refocus refetch, not a tick.)
- **`focusManager`**: "focused" means `document.visibilityState !== 'hidden'` (SOURCE `focusManager.ts:137`), heard through `visibilitychange` (`:28`), and replaceable (`setEventListener`, `setFocused`). On becoming visible, each query with a stale, enabled observer refetches (`refetchOnWindowFocus`, default true) and paused fetches continue. That needs `queryClient.mount()`, which the adapters' provider calls: RAN `p02` H, `same on a client whose mount() was never called (staleTime 0): calls=1`.
- **`onlineManager`** and **`paused`**: with the default `networkMode: 'online'`, a fetch that cannot start offline is `fetchStatus: 'paused'` and its `queryFn` is not called; it starts on reconnect. RAN `p02` F: `mounted offline: calls=0 status=pending fetchStatus=paused isPaused=true isLoading=false`, `online: calls=1 …`. A fetch already in flight is not paused by going offline (RAN `p01` F2). A **retry** also waits for the tab: after its delay, a retry pauses while the tab is hidden or the device offline. SOURCE `retryer.ts:274-279`; RAN `p02` G: `first attempt failed while hidden, 60 s: calls=1 status=pending fetchStatus=paused failureCount=1`, `visible again: calls=2`. The first attempt of a fetch is gated on online only, not on visibility (`retryer.ts:188` `canStart`).
- **No shared clock.** Each observer's interval counts from its own mount, and restarts on every state change of its query. RAN `p02` E:
  ```
  fetch starts: A#1@0s B#1@5s A#2@12s B#2@17s A#3@24s B#3@29s A#4@36s B#4@41s
  interval 10 s, each fetch takes 3 s: slow#1@0s slow#2@13s slow#3@26s slow#4@39s slow#5@52s (the interval restarts on every state change of the query)
  two observers of one query, intervals 10 s and 4 s: shared#1@0s shared#2@4s shared#3@8s shared#4@12s shared#5@16s shared#6@20s
  ```
  So the period is the interval plus the fetch's duration, and of two observers on one query only the shorter interval ever fires. SOURCE `queryObserver.ts:861-866` (`onQueryUpdate` calls `#updateTimers`), `:541` (`#clearRefetchInterval()` first). Absence: `grep -niE "\b(clock|beat|heartbeat|tick)\b" packages/query-core/src/*.ts` finds only comments about the event loop. The one global seam is `timeoutManager.setTimeoutProvider` (`timeoutManager.ts:94-107`), which replaces `setTimeout`/`setInterval` for the whole library; a provider could align timers, but nothing in the library does.

## 3. R4: `staleTime`, `isStale`, `refetchOnMount`, and `Infinity` / `'static'` under invalidation

- `staleTime` defaults to 0, so `isStale` is `true` the moment data lands. With a `staleTime`, a per-observer timer flips `isStale`; turning stale fetches nothing. RAN `p03` A: `staleTime 30 s … 29.999 s later: isStale=false`, `30.001 s later: isStale=true calls=1 (turning stale starts no fetch)`. SOURCE `queryObserver.ts:526-530`.
- Staleness is consulted by: a mount (`refetchOnMount`, default true), a refocus, a reconnect, an observer's key change or enabling (`queryObserver.ts:945-957`), and the imperative `query()`. `'always'` ignores it. An interval tick, `invalidateQueries`, `refetchQueries` and `refetch()` do not consult it. RAN `p03` B:
  ```
  staleTime 30 s, data 10 s old                              -> refetch on mount: false (isStale=false, data shown at once=v1)
  staleTime 30 s, data 31 s old                              -> refetch on mount: true (isStale=true, data shown at once=v1)
  staleTime 30 s, data 31 s old, refetchOnMount false        -> refetch on mount: false (isStale=true, data shown at once=v1)
  staleTime 30 s, data 10 s old, refetchOnMount 'always'     -> refetch on mount: true (isStale=false, data shown at once=v1)
  staleTime Infinity, data 1 h old                           -> refetch on mount: false (isStale=false, data shown at once=v1)
  staleTime 'static', data 1 h old, refetchOnMount 'always'  -> refetch on mount: false (isStale=false, data shown at once=v1)
  ```
- **`staleTime: Infinity` under `invalidateQueries`**: refetched at once if observed; an invalidated query is stale whatever its `staleTime`. RAN `p03` C: `staleTime Infinity: refetched=true isInvalidated=true observer isStale=true isFetching=true`. SOURCE `query.ts:577` `if (this.state.isInvalidated) { return true }`.
- **`staleTime: 'static'` under `invalidateQueries`**: not refetched, and `isStale` stays `false` although the query's flag is set; `refetchQueries` skips it too; `observer.refetch()` still fetches; `resetQueries` empties it and fetches. RAN `p03` C: `staleTime static: refetched=false isInvalidated=true observer isStale=false isFetching=false`, `refetchQueries(): refetched=false`, `observer.refetch(): refetched=true`, `resetQueries(): calls=3 data=undefined`. SOURCE `query.ts:572-575` (`'static'` returns `false` before the invalidated check), `query.ts:508-520` (`isStatic` needs data and an observer that says `'static'`). `'static'` belongs to observers: a query nobody observes is not static, and what it does on the next mount depends on that observer's `staleTime` (RAN `p03` D: `mounts again with 'static': calls=1 isStale=false`, `mounts again with Infinity: calls=2 isStale=true`).

## 4. R6: failure and retry

- **Defaults**: 3 retries (0 on a server), delay `min(1000 * 2^n, 30000)` ms, no jitter. SOURCE `retryer.ts:87-89`, `:251`. RAN `p04` A `attempts began at (s): 0, 1, 3, 7`; B (`retry: 8`) `gaps between attempts (s): 1, 2, 4, 8, 16, 30, 30, 30`.
- **While retrying** the status does not move and `error` stays `null`; the failure shows only in `failureCount` and `failureReason`. First load, RAN `p04` A: `after attempt 3 fails: status=pending fetchStatus=fetching data=undefined error=null … failureCount=3`. Background refetch, RAN `p04` C: `attempt 3 has failed: status=success fetchStatus=fetching data=ok@1 error=null isStale=false … failureCount=3`.
- **After the retries are used up**: `status: 'error'`, `error` set, the older data kept beside it, `isRefetchError: true`, and the query is marked invalidated, so `isStale: true`. RAN `p04` C: `retries used up: status=error fetchStatus=idle data=ok@1 error=Error(boom) isStale=true … failureCount=4`, `isRefetchError=true isLoadingError=false dataUpdatedAt<errorUpdatedAt=true`. SOURCE `query.ts:1005-1019` (`isInvalidated: true`). There is no option that hides the older data.
- **No slow retry afterwards.** A query with no interval, still observed, is never fetched again by the library. RAN `p04` A: `30 min later, still observed, no interval: attempts=4`. What fetches it again: a mount (`retryOnMount`, RAN `p04` F), a refocus or reconnect (it is stale), a manual refetch, or its interval.
- **With an interval**, each tick after the error starts a new fetch with its own three retries, and the interval counts from the error. RAN `p04` D: `attempts began at (s): 0, 1, 3, 7, 19, 20, 22, 26, 38, 39, 41, 45, 57, 58, 60`. A tick during the retries joins the fetch.
- Imperative reads do not retry by default: RAN `p04` E `client.query(): rejected boom, attempts=1`; SOURCE `queryClient.ts:619-621`.

## 5. R7: the key changes on an observer

- **Same tick, no placeholder**: the result is the new key's: `data: undefined`, `pending` / `fetching` if that key is not cached; a cached key's data at once. Each key is its own cache entry. RAN `p05` A: `same tick after setOptions(key 2): status=pending fetchStatus=fetching data=undefined …`, `back to key 1 (cached, fresh): status=success fetchStatus=idle data=quote-for-1 … | calls=2`.
- **`placeholderData: keepPreviousData`** (v5's form of the old `keepPreviousData: true`; the function is `(previousData) => previousData`, `utils.ts:586-590`): the previous key's data is shown with `isPlaceholderData: true`, and the result claims `status: 'success'`, `isLoading: false`, `isRefetching: true`, `dataUpdatedAt: 0`. RAN `p05` B. The placeholder is shown only while the new key is `pending` (SOURCE `queryObserver.ts:641-645`), so when the new key's fetch fails for good the carried value is gone: `key 3 fails (retries used up): status=error fetchStatus=idle data=undefined error=Error(boom) … isPlaceholderData=false`.
- The fetch for the key that was left is aborted if its `queryFn` read the signal, else it finishes and is cached under its own key (RAN `p05` C).
- **No debounce.** `grep -rniE "debounce|throttle" packages/query-core/src packages/svelte-query/src` (tests excluded): no file. RAN `p05` D: `fetches started for the five keys: 5`.
- In the Svelte adapter the new options reach the observer in an `$effect.pre`, so within the tick that changed the key the result is still the old key's (RAN `p10` C: `same tick after amount = '2' (before effects run): data=quote-1 status=success`, `after flushSync: data=undefined status=pending fetchStatus=fetching`).

## 6. R8: dropping what a query holds at once and reading again

- **`resetQueries`** is the analog. It cancels a fetch in flight (the late result is discarded even if the `queryFn` ignored the signal), sets the query back to its initial state and refetches the active ones in the same tick. RAN `p06` A: `same tick: status=pending fetchStatus=fetching data=undefined error=null … | calls=2`; `with a fetch in flight: call 2 aborted=true, calls=3`, `call 2 resolves late: status=pending fetchStatus=fetching data=undefined`. A listener is handed `pending/idle/undefined -> pending/fetching/undefined -> success/idle/terms-2`. SOURCE `queryClient.ts:429-441`, `query.ts:461-464`.
  - "Initial state" is `initialData` if the query has one, not nothing (RAN `p06` A: `data=initial … (back to initialData, not to nothing)`).
  - An unobserved query is emptied and read when next observed (RAN `p06` B: `data=undefined status=pending fetchStatus=idle calls=1`).
  - Which queries: by key prefix, or by a `predicate`; with tags kept in `meta`, a predicate drops by tag. RAN `p06` E: `resetQueries({ predicate: meta.tags has 'quotes' }): quote=undefined balance=bal calls=3`.
- **`removeQueries`** takes the query out of the cache and tells its observers nothing: the observer goes on showing the removed data until its next fetch trigger builds a new query. RAN `p06` C: `same tick: in cache=false | observer still shows status=success fetchStatus=idle data=terms-1`, `listener told: nothing; calls=1`, `at the observer's next interval tick: calls=2 status=pending fetchStatus=fetching data=undefined`. SOURCE `queryCache.ts:235-242`.
- **`setQueryData(key, undefined)`** does nothing. RAN `p06` D; SOURCE `queryClient.ts:312-314` `if (data === undefined) { return undefined }`.

## 7. R9: `structuralSharing` / `replaceEqualDeep`

On by default. It keeps identity through plain objects and plain arrays, comparing leaves with `===`; **bigints are primitives, so equal bigints compare equal and nested objects holding them keep their identity**. Anything that is not a plain object or array (Map, Set, Date, class instance, typed array) is returned new, and one such value anywhere inside makes every object above it new. RAN `p07` A:

```
flat object of bigints, equal                        -> previous kept (identity held)
nested objects and arrays of bigints, equal          -> previous kept (identity held)
bigint beyond 2^64, equal                            -> previous kept (identity held)
Map with equal entries                               -> next returned (new identity)
Set with equal members                               -> next returned (new identity)
Date with equal time                                 -> next returned (new identity)
class instance with equal fields                     -> next returned (new identity)
plain object holding an equal Date                   -> next returned (new identity)
plain object holding an equal Map                    -> next returned (new identity)
object with an undefined field vs the field missing  -> next returned (new identity)
Uint8Array with equal bytes                          -> next returned (new identity)
```

- SOURCE `utils.ts:402` `if (!array && !(isPlainObject(a) && isPlainObject(b))) return b`; `:417` `if (aItem === bItem) {`.
- Sharing is partial: an unchanged branch keeps its identity under a changed root (RAN `p07` B: `root kept=false | unchanged branch kept=true | changed branch kept=false`).
- Through a query, an equal refetch keeps `data`'s identity while `dataUpdatedAt` moves, and bigints draw no complaint (RAN `p07` C: `data identity kept=true | dataUpdatedAt moved=true | listener calls for the refetch=2`, `query-core complaints on console.error: 0`). The dev-mode message "Structural sharing requires data to be JSON serializable" (`utils.ts:558`) is printed only if `replaceEqualDeep` throws, which bigints do not cause.
- `structuralSharing: false` turns it off; a function `(oldData, newData) => data` replaces it, which is how a Map is kept (RAN `p07` D).
- **A bigint in a query key throws** (R1): the default key hash is `JSON.stringify`. RAN `p07` E: `new QueryObserver with a bigint in the key throws: JSON.stringify cannot serialize BigInt.`; a `queryKeyHashFn` fixes it. And a function in a key hashes to `null`, so two readers would share one key: `hashKey(['k', f1]) = ["k",null]; two different functions give one hash: true`. SOURCE `utils.ts:323-334`. A key built from "the reader's identity and its arguments" cannot be had from the default hash.

## 8. R10: dependent queries and the imperative forms

- **Dependent queries**: `enabled` (a boolean or a function of the query) or `queryFn: skipToken`. The library has no notion of one query's arguments coming from another; the adapter re-evaluates the options, and the observer fetches when `enabled` turns true or the key changes. While waiting the result is `pending` / `idle` with `isEnabled: false`, `isLoading: false`, `isStale: false`. RAN `p08` A, both styles: `before the account lands: balance calls=0 | status=pending fetchStatus=idle … isEnabled=false isLoading=false isPending=true`, `the account lands: balance calls=1`. A disabled observer ignores `invalidateQueries` and `refetchQueries`; `observer.refetch()` fetches with `enabled: false` and fails with `skipToken` (`status=error error=Missing queryFn: '["y"]'`).
- **The survey's claim is right, at the pinned version (which is the latest).** `queryClient.query` and `queryClient.infiniteQuery` exist; `fetchQuery`, `prefetchQuery`, `ensureQueryData` and their infinite twins are deprecated.
  - RAN `p08` B: `typeof queryClient.query = function`, `typeof queryClient.infiniteQuery = function`, and the four old ones still `function`.
  - SOURCE `queryClient.ts:649` `@deprecated Use queryClient.query(options) instead. This method will be removed in the next major version.` (`fetchQuery`); `:688` the same for `prefetchQuery`, with "You can swallow errors with `.catch(noop)`"; `:206` `@deprecated Use queryClient.query({ ...options, staleTime: 'static' }) instead.` (`ensureQueryData`).
  - SOURCE `packages/query-core/CHANGELOG.md`, under `## 5.102.0`: "add query and infiniteQuery methods, deprecate old imperative methods" (#10658).
  - DOCS (repository, same commit) `docs/framework/react/guides/migrating-to-v5.md`: "These methods are deprecated with the introduction of `queryClient.query` and `queryClient.infiniteQuery` and will be removed in v6." The generated reference `docs/framework/svelte/reference/classes/QueryClient.md` carries a "Deprecated" block under each.
- **`staleTime` is the knob** of `query()`. RAN `p08` C, with a value held that is already stale:
  ```
  query({})  (staleTime 0)                                       -> began a read: true; resolves with read-now
  query({ staleTime: 60 s })                                     -> began a read: false; resolves with held
  query({ staleTime: 'static' })                                 -> began a read: false; resolves with held
  ensureQueryData({ revalidateIfStale: true })  (deprecated)     -> began a read: true; resolves with held
  prefetchQuery({})  (deprecated)                                -> began a read: true; resolves with undefined
  query({ staleTime: 'static' }) with nothing held                  -> began a read: true; resolves with first
  ```
  `'static'` returns what is held even when it was invalidated; any other `staleTime`, `Infinity` included, reads again after an invalidation (RAN `p03` E).
- **Our two imperative forms.** "Take what is held, read only if nothing is" is `query({ staleTime: 'static' })`. "Wait for the value as it is now (always a new read)" has no single call: `query({ staleTime: 0 })` **joins** a read already in flight (RAN `p08` D: `query({ staleTime: 0 }) during call 2: calls=2 (it joins the read that began earlier)`, `it resolves with from-the-earlier-read`). The nearest is `await refetchQueries({ queryKey, exact: true })` followed by `getQueryData`: it cancels and reads anew, but only for a query that holds data and is not disabled, and it resolves with nothing (RAN `p08` D: `calls 3 -> 4`).
- Imperative reads make no observer; the query then sits unobserved until `gcTime` (RAN `p08` E: `observers=0 gcTime=300000 ms`).

## 9. R11: the twelve situations on a TanStack observer result

Each row is a run of `probes/p09-situations.mjs`, which prints every field asked about; the table keeps the fields that tell rows apart. `isEnabled` is `true` except in (1).

| Ours                                            | Produced by                         | `status` / `fetchStatus` | `data`      | `error` | Flags that are `true`; counters                                               |
| ----------------------------------------------- | ----------------------------------- | ------------------------ | ----------- | ------- | ----------------------------------------------------------------------------- |
| (1) nothing asked for                           | `enabled: false` or `skipToken`     | `pending` / `idle`       | —           | `null`  | none; `isEnabled=false`, `isStale=false`                                      |
| (2) asked for, never read, nobody watches       | an observer never subscribed        | `pending` / `idle`       | —           | `null`  | `isStale`                                                                     |
| (3) first read running                          |                                     | `pending` / `fetching`   | —           | `null`  | `isStale` `isFetching` `isLoading`                                            |
| (4) waiting for typing to stop                  | cannot be produced                  |                          |             |         |                                                                               |
| (5) a value, no read running                    |                                     | `success` / `idle`       | value       | `null`  | `isStale` is `false` within `staleTime`, `true` beyond it or once invalidated |
| (6) a value, a newer read running               |                                     | `success` / `fetching`   | value       | `null`  | `isFetching` `isRefetching`                                                   |
| (7) carried over from other arguments           | `placeholderData: keepPreviousData` | `success` / `fetching`   | other key's | `null`  | `isPlaceholderData` `isStale` `isFetching` `isRefetching`; `dataUpdatedAt=0`  |
| (8) failed, nothing to show, no read running    |                                     | `error` / `idle`         | —           | error   | `isLoadingError` `isStale`; `failureCount=4`                                  |
| (9) failed, nothing to show, retry running      | (9a) a retry inside the same fetch  | `pending` / `fetching`   | —           | `null`  | `isFetching` `isLoading`; `failureCount>=1`, `failureReason`                  |
|                                                 | (9b) a new fetch after the error    | `pending` / `fetching`   | —           | `null`  | as (3); only `errorUpdatedAt` is still set                                    |
| (10) failed, older value shown, no read running |                                     | `error` / `idle`         | value       | error   | `isRefetchError` `isStale`; `failureCount=4`                                  |
| (11) failed, older value shown, retry running   | (11a) a retry inside the same fetch | `success` / `fetching`   | value       | `null`  | as (6); `failureCount>=1`, `failureReason`                                    |
|                                                 | (11b) a new fetch after the error   | `error` / `fetching`     | value       | error   | `isRefetchError` `isFetching` `isRefetching` `isStale`                        |
| (12) terms dropped, nothing to show             | `resetQueries`                      | `pending` / `fetching`   | —           | `null`  | field for field (3)                                                           |

RAN `p09`, the lines the table rests on most:

```
(9b) failed, nothing to show, a new read running  [refetch after the error]
     status=pending fetchStatus=fetching data=undefined error=null
     dataUpdatedAt=0 errorUpdatedAt=set failureCount=0 failureReason=null
(11b) failed, older value shown, a new read running  [refetch after the error]
     status=error fetchStatus=fetching data=v1 error=Error(boom)
(5c) a value, no read running, invalidated since (refetchType 'none')
     note: the reason is only on the query: query.state.isInvalidated=true; the result is field for field (5b)
```

The asymmetry between (9b) and (11b) is one line: a fetch that starts on a query with no data resets `error` and `status`. SOURCE `query.ts:1069-1073` `...(data === undefined && ({ error: null, status: 'pending' } as const))`.

**What TanStack can tell apart that the fields in the brief (`current`, `loading`, `error`, `updatedAt`, `chainId`, `blockNumber`) cannot:**

- within (5), fresh from not fresh (`isStale`). It does not say why on the result: too old and invalidated read the same; `query.state.isInvalidated` on the query does.
- a read that is **paused** (offline, or a retry in a hidden tab) from one that is running: `fetchStatus: 'paused'`, `isPaused`, and then `isLoading` is `false` (RAN `p09` extras).
- a read whose attempt has failed and is being retried, before any error is declared: `failureCount`, `failureReason` (9a, 11a).
- when the error happened as distinct from when the data did: `errorUpdatedAt` beside `dataUpdatedAt`.
- (1) from (2): `isEnabled`.
- whether anything landed since this observer mounted: `isFetchedAfterMount` (SOURCE `queryObserver.ts:739-741`).

**What our twelve tell apart that TanStack cannot:**

- (4): there is no such state.
- (9) from (3): during in-fetch retries `error` is `null` (9a), and a new fetch after the error wipes it (9b). Only `failureCount` (9a) or `errorUpdatedAt` (9b) hint at it.
- (12) from (3): a reset query is a query that never loaded.
- (11) is two states in TanStack, one of which (11a) shows no error.
- where a value was read (`chainId`, `blockNumber`): no field; `dataUpdatedAt` is a wall-clock time.
- (7) is reported as `status: 'success'`; a reader must check `isPlaceholderData` to know the value is not this key's.

## 10. R1 and R2 in `@tanstack/svelte-query` 6

- **How a query is made**: `createQuery(() => options, () => queryClient?)`. The options are an accessor so that they can read runes; the client comes from Svelte context (`QueryClientProvider`) unless the second accessor gives one. The result is one proxy object whose top-level fields are `$state.raw`, not to be destructured. SOURCE `svelte-query/src/createBaseQuery.svelte.ts:27-32`, `:37-41` (`$derived.by` over `options()`), `svelte-query/src/containers.svelte.ts:47-73`.
- **What makes it observe: being made, for the component's lifetime.** The observer is subscribed eagerly, in the body of `createQuery`, and unsubscribed in `onDestroy`. Whether anything reads the result plays no part. SOURCE `createBaseQuery.svelte.ts:83-86`:
  ```ts
  let unsubscribe =
  	isRestoring.current && typeof window !== 'undefined'
  		? () => undefined
  		: observer.subscribe(() => update(createResult()));
  ```
  and `:104-108` `try { onDestroy(() => { unsubscribe() }) } catch (e) {}`. Changed options reach the observer through `$effect.pre` (`:110-116`, via `watchChanges` in `svelte-query/src/utils.svelte.ts:8-20`).
- **Not `createSubscriber`.** That is used only by `ReactiveValue` (`containers.svelte.ts:20-37`), which backs `useIsFetching` and `useIsMutating`; searched `packages/svelte-query/src` for `createSubscriber|ReactiveValue`.
- **Outside a component (a module-level singleton): it throws.** RAN `p10` A: `throws: https://svelte.dev/e/effect_orphan`, `queryFn calls=0 observers on the query=0`. The `$effect.pre` calls need an owner.
- **Inside `$effect.root`** (what the package's own testing guide does; DOCS `docs/framework/svelte/testing.md`: "Create the query inside `$effect.root` … and clean up the effect root in `finally`") it works, fetches although nothing reads it, and **destroying the root does not unsubscribe it**: `onDestroy` is the only unsubscribe on that path and there is no component, so its throw is swallowed by the `try`. RAN `p10` B:
  ```
  nothing has read the result: queryFn calls=1 observers=1 (it subscribes as it is made)
  the effect root is destroyed: observers=1 (onDestroy is the unsubscribe, and there is no component)
    invalidateQueries after the destroy: queryFn calls=2 (still an active query: it refetches)
  ```
- **Read where no effect is**: a plain read of the latest result; no throw, no warning, and no effect on what is fetched. RAN `p10` B: `read outside any effect: status=pending fetchStatus=fetching data=undefined (no throw)`, `read through a $derived no effect owns: v1v1 (no throw)`.
- **R1**: two `createQuery` calls with one key are two observers of one query and one fetch (RAN `p10` D: `queryFn calls=1 observers on the one query=2`). The key is always named by the caller.
- Not run: a query inside a mounted component (no DOM in the probe). That `onDestroy` unsubscribes there is SOURCE only.

## 11. T1: does TanStack test query-core against a model, or with property-based or state-machine tests?

No. SOURCE, by search of the whole repository at the tag: `grep -rilE "fast-check|fc\.assert|fc\.property|property-based|state machine|stateMachine|xstate|model-based|modelRun|fc\.commands|quickcheck|jsverify|testcheck|hypothesis"` over `*.ts`, `*.tsx`, `*.json`, `*.md`, `*.yaml` (excluding `node_modules`, `.git`): no file. `grep -c fast-check pnpm-lock.yaml`: 0. What is there: `packages/query-core/src/__tests__/`, 43 files, about 653 example tests (`it(` / `test(`) under vitest, 17 of the files with `vi.useFakeTimers`, four uses of `.each`, and `*.test-d.ts(x)` type tests. Each test is one hand-written scenario.

---

## Corrections to the earlier survey

1. **"TanStack's `cancelRefetch: true` default is the nearest thing [to our counter]": imprecise, and weaker than it reads.** The default is `true` only for the calls a program makes by name (`invalidateQueries`, `refetchQueries`, `resetQueries`, `observer.refetch`, `fetchNextPage`/`fetchPreviousPage`), and it cancels only when the query already holds data. A first load in flight is joined; an unobserved query is not refetched at all; every automatic trigger (mount, interval, refocus, reconnect) and every imperative read (`query`, `fetchQuery`) joins. Nothing orders a fetch against an invalidation: whatever lands clears `isInvalidated`. Section 1 lists six ways a read begun before `invalidateQueries` ends up held as not-invalidated after it, each RAN. DOCS (`docs/framework/react/guides/migrating-to-react-query-4.md`) states the aim: "Calling `refetchQueries` or `invalidateQueries` after a mutation might not yield the latest result if a previous slow fetch was already ongoing", and adds "There is no change in behavior for automatically triggered fetches".
2. **"Observers, retry backoff, collection of unobserved queries. No block clock, no call sharing, no tags": right, with two things to say exactly.**
   - _Call sharing_: there is sharing at the level of the query: all observers of a key, and every imperative read of it, share one fetch (RAN `p10` D, `p01` D). There is none beneath it: two queries with different keys that make the same request make it twice. Searched `packages/query-core/src/*.ts` for `dedup|dedupe|coalesce|batcher|dataloader`: one unrelated comment.
   - _Tags_: none by that name, but invalidation selects by key prefix (`partialMatchKey`, `utils.ts:343`), `exact`, `type`, `stale`, `fetchStatus` and an arbitrary `predicate`, and a query carries free-form `meta`; a predicate over `meta` is a tag (RAN `p06` E). A query does not name what invalidates it; the invalidating call names the queries.
   - _No clock_: confirmed, and intervals are not even regular (section 2).
3. **"TanStack is moving to one `query()` with `staleTime` as the knob; `fetchQuery`, `prefetchQuery`, `ensureQueryData` are deprecated": correct** at 5.108.4, since 5.102.0 (section 8).
4. Not in the survey as quoted, but worth stating against any assumption that the Svelte 5 adapter observes "while read": it does not (section 10).

## What TanStack does that no question asked about, and a library like ours might want

What this list is for: candidates to weigh, not recommendations.

- **A `paused` standing for a read** (`fetchStatus: 'paused'`, `networkMode`): a read that is wanted but cannot run now, shown as such, and resumed by an event rather than a timer.
- **Retries inside one read**, with `failureCount` and `failureReason` visible while the status stays put. The reader sees "third attempt" before it sees "failed".
- **The abort signal as a statement of intent**: whether the `queryFn` read `signal` decides if the last observer leaving cancels the read or lets it finish for the cache (`query.ts:642-653`).
- **`isStale` on the result**, with a timer that flips it, and `refetchOnMount` / `refetchOnWindowFocus` / `refetchOnReconnect` each taking `true | false | 'always'` or a function of the query.
- **`refetchInterval` as a function of the query** (`queryObserver.ts:533-537`): a period that depends on what was last read, or `false` to stop.
- **`select`** on an observer, memoised, with its own structural sharing; and **`notifyOnChangeProps`** / tracked props, so a listener is called only when a field it read changed (`queryObserver.ts:783-817`).
- **The promise `invalidateQueries` returns**, which settles when the refetches of the active queries have (our W2's promise), with the caveat of section 1 that it can settle on a read begun earlier.
- **`cancelQueries` with revert** and `setQueryData`, the pair behind optimistic updates; `initialData` with `initialDataUpdatedAt`; `placeholderData` as a function that is handed the previous query.
- **Seams for the host**: `focusManager.setEventListener`, `onlineManager.setEventListener`, `timeoutManager.setTimeoutProvider`, `notifyManager.setScheduler`, `environmentManager.setIsServer`. All are module singletons, shared by every `QueryClient` in the page.
- **A cache event stream** (`queryCache.subscribe`: `added`, `removed`, `updated` with the action, `observerAdded`, …), which is what the devtools are built on; and `QueryCache`-wide `onError` / `onSuccess` / `onSettled`.
- **`gcTime` as a duration**, not a yes/no: what nobody watches is kept for a while, so a quick visit back shows it at once.
- Persistence and hydration (`dehydrate` / `hydrate`, persisters), which our W5 chooses not to have.

## Could not verify

- `createQuery` inside a mounted component (subscribe on creation, unsubscribe on destroy): read in source, not run.
- Behaviour in a real browser's hidden tab: `focusManager.setFocused(false)` stood in for `visibilityState: 'hidden'`; the mapping between the two is SOURCE (`focusManager.ts:137`).

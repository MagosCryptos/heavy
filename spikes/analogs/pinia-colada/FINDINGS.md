# Pinia Colada: findings

What was examined, all resolved on 2026-12-02:

| Package                                | Version          | Published                                |
| -------------------------------------- | ---------------- | ---------------------------------------- |
| `@pinia/colada`                        | 2.0.0 (`latest`) | 2026-11-30                               |
| `@pinia/colada-plugin-auto-refetch`    | 0.2.7            | 2026-09-23                               |
| `@pinia/colada-plugin-retry`           | 1.0.3            | 2026-09-28                               |
| `@pinia/colada-plugin-delay`           | 0.2.1            | 2026-03-31                               |
| `@pinia/colada-plugin-cache-persister` | 1.1.3            | 2026-10-02 (installed and read, not run) |
| `@pinia/colada-plugin-debug`           | 0.0.8            | 2026-03-06 (read, not run)               |
| `@pinia/colada-plugin-tanstack-compat` | 0.1.0            | 2026-03-06 (read, not run)               |
| `pinia`                                | 4.1.0            | peer                                     |
| `vue`                                  | 3.5.46           | peer                                     |

Source: `posva/pinia-colada` at tag `v2.0.0` (commit `80197d3`), cloned into the scratch directory. Every `SOURCE` mark below means that repository at that tag unless it names another package. The non-test files of `src/` and of every plugin were read whole; `infinite-query.ts` was skimmed.

Probes: `probes/p01` … `p12`, run by `bun run probes` (12 probes, 0 failed; the full print is `OUTPUT.txt`). They run the published 2.0.0 build headless: an app that is never mounted, effect scopes as consumers, fake timers, query functions settled by hand. `p03` mounts real components in happy-dom because `refetchOnMount`, the visibility listener and the auto-refetch plugin exist only with a component or a `document`.

**Version question settled.** It is 2.0.0, two days old. 1.0.0 was 2026-03-06; the last 1.x was 1.4.9 (2026-10-30). The major has one breaking change: `queryCache.invalidateQueries()` no longer rejects when a refetch it started fails (SOURCE `CHANGELOG.md:1-23`: "`queryCache.invalidateQueries()` resolves even if a refetch fails"; RAN `p11`, "the same, the refetch fails": `mutateAsync: resolved "created"`, query `status: "error"`). The same release adds `streamedQuery()`, `streamedMutation()`, and a `signal` plus `cancel()` for mutations. 1.0.0's breaking change was the removal of the two-argument `useQuery(options, paramsGetter)` form (SOURCE `CHANGELOG.md:147-163`).

---

## 1. R1. Keys

**How a query is identified.** By a `key` the app writes: an array of JSON values, plain, a ref, or a getter. The cache is a `Map` from the serialised key to the entry.

- Serialisation is `JSON.stringify` with object keys sorted. SOURCE `src/entry-keys.ts:16-20`: `JSON.stringify(key, (_, val) => !val || typeof val !== 'object' || Array.isArray(val) ? val : Object.keys(val).sort()…`.
- RAN `p01`: `['a', {y: 2, x: 1}]: ["a",{"x":1,"y":2}]`; `['a', {x: undefined}]: ["a",{}]`; `['a', null] same hash as ['a', undefined]: true`; `['a', '1'] vs ['a', 1]: ["a","1"] vs ["a",1]`; `['a', new Map([[1, 2]])]: ["a",{}]`.
- **A bigint in a key throws.** RAN `p01`: `['a', 1n] throws: TypeError(JSON.stringify cannot serialize BigInt.)`.
- An empty key throws in development only. RAN `p01`: `throws: PINIA_COLADA_R0003(useQuery() was called with an empty array as the key…)`; SOURCE `src/query-store.ts:534`.

**Hierarchical matching.** Filters (`getEntries`, `invalidateQueries`, `cancelQueries`, `setQueriesData`) match by subset: a filter key matches every entry whose key starts with it, and objects and arrays inside match partially. SOURCE `src/entry-keys.ts:35-49` (`isSubsetOf`); the scan is linear over the whole map (`src/entry-keys.ts:138-142`, `for (const entry of map.values())`). RAN `p01`: `{key: ['todos']}` hits `["todos"]  ["todos",1]  ["todos",{"page":2,"status":"open"}]  ["todos",1,"comments"]`; `{key: ['todos', {status: 'open'}]}` hits `["todos",{"page":2,"status":"open"}]`; `exact: true` hits only `["todos"]`. Filters also take `active`, `stale`, `status` and a `predicate` (SOURCE `src/query-store.ts:503-509`).

**Sharing.** Two `useQuery` calls with one key are one entry and one fetch, whatever query function each passed. RAN `p01`: `calls of the first query function: 1`, `calls of the second query function (same key, another function): 0`, `entries in the cache: 1`, `consumers of the entry (deps): 2`. The entry keeps the options of whoever ensured it last (`entry.options.query is the second function (the last ensure wins): true`), so the function that runs depends on who asks: each `useQuery` result's `refetch()` uses its own options, `invalidateQueries` uses the entry's (`a.refetch() called: first function: 2 call(s), second function 0 call(s)`; `invalidateQueries called: first function: 2 call(s), second function 1 call(s)`). The library once warned about one key with two functions and removed the check (SOURCE `src/use-query.ts:150-152`: "it ended up creating too many false positives and was removed").

**`defineQueryOptions`** is the identity function at runtime; it only tags the key's type so `getQueryData(key)` is typed. SOURCE `src/define-query-options.ts:87-91` (`return setupOrOptions`). RAN `p01`: `defineQueryOptions(fn) === fn (identity, types only): true`. Its function form is how arguments are passed: `useQuery(() => userQuery(id.value))`; the key is still written by hand inside it (`the key is still written by the app, in the options function: ["user",1]`).

**`defineQuery`** runs a setup function once per app, in an effect scope the cache owns, and hands every caller the same returned refs; the scope is paused when the last caller leaves and resumed for the next. SOURCE `src/query-store.ts:370-393`, `src/define-query.ts:112-138`. RAN `p01`: `setup ran: 1 time(s)`, `a.data === b.data (same refs): true`, `fetches: 1`, `consumers of the entry: 2`.

**Deriving the key from the function and its arguments.** Nothing in the library does it. `key` is a required option (SOURCE `src/query-options.ts:166`) and the query function takes no arguments of the app's (DOCS https://pinia-colada.esm.dev/guide/queries.html, `docs/guide/queries.md:90`: "Since queries are automatically triggered by Pinia Colada, the `query` function cannot accept custom parameters"). Where I looked for an automatic key: `src/` for where a key is built (only `toValue(options.key)` in `ensure`, `src/query-store.ts:531`). The docs list two third-party integrations that generate keys outside the library (oRPC, Hey API: DOCS `docs/community.md`); UNVERIFIED, I did not read them.

**A dimension every key carries.** There is no option for one. Where I looked: `src/` for `prefix`, `namespace`, `keyPrefix` (no match), and `UseQueryOptionsGlobal` (`src/query-options.ts:16-72`: `enabled`, `staleTime`, `gcTime`, the three refetch triggers, `placeholderData`, `ssrCatchError`). Two things come near:

- One cache per Pinia instance: the same key in two Pinias is two entries. RAN `p01`: `same key in two Pinias: fetches: 2`.
- An action subscriber can replace the options argument of `ensure` before it runs, because Pinia hands subscribers the very array it then applies (SOURCE `pinia@4.1.0 dist/pinia.js:1131-1149`: `const args = Array.from(arguments)` … `fn.apply(…, args)`). RAN `p12`: the app wrote `["balance","0xabc"]`, `the entry in the cache: ["chain:1","balance","0xabc"]`. Filters are not rewritten by that: `getEntries({key: ["balance"]}) finds it: false`. This is not a documented use of the hook.

## 2. R2. What makes an entry active

**An entry is active while its `deps` set is non-empty.** SOURCE `src/query-store.ts:357-359`: `get active() { return this.deps.size > 0 }`. The consumer added to it is the component instance or, outside a component, the current effect scope (`src/use-query.ts:138`: `hasCurrentInstance || getCurrentScope()`). A component is added on mount and removed on unmount; a scope is added at once and removed on dispose (`src/use-query.ts:246-264`). Activity is ownership, not reading: nothing tracks whether anyone reads `data`.

- **Effect scope.** RAN `p02`: same tick as `useQuery()`: `status: "pending", asyncStatus: "loading"` … `active: true, pending: "call begun t+0"`, `fetches started in the same tick: 1`. After `scope.stop()`: `active: false` … `gcTimeout set: true`.
- **Pinia store.** The store's scope is the consumer, and it never ends. RAN `p02`: `invalidateQueries with no component mounted: fetches: 2`. DOCS https://pinia-colada.esm.dev/guide/queries.html (`docs/guide/queries.md:326`): "it's a bad idea to consume a query within a store, as it will make the query _immortal_".
- **No scope, inside the app's injection context.** The query fetches once and is never active, so nothing refetches it and it is collected. RAN `p02`: `fetches: 1`; `invalidateQueries: fetches: 1 | {when: 0, stale: true, active: false…}`; `after gcTime the entry is in the cache: false`; `the reader still shows: {status: "success"… data: "v1"}`. The reader keeps a removed entry for good.
- **No scope and no injection context** (a bare module-level call). `inject()` returns nothing, so the defaults are missing, `enabled` is undefined, and the query never fetches. RAN `p02`: `[console.warn] [Vue warn]: inject() can only be used inside setup()…`, `useQuery() returns a result; fetches: 0`.

**Read where nothing tracks it.** No error and no effect: the refs are plain computeds. RAN `p02`: `read in a computed nobody watches: undefined (no throw)`. There is nothing like our throw on an unowned derived. `useQueryState(key)` reads an entry without becoming a consumer and without fetching (`useQueryState of a key nobody asked: {status: undefined, data: undefined, isPending: true}`, `consumers: 1`).

**The last user leaves.**

- A fetch in flight is aborted, but the entry keeps it as its pending call. SOURCE `src/query-store.ts:428-430`: `if (!entry.deps.size && !entry.pending?.settled) { entry.pending?.abortController.abort() }`. If the query function ignores the signal, its result still lands in the inactive entry. RAN `p02`: `scope stopped: signal aborted: true`, then `the query function ignores the signal and resolves: status=success data="landed though aborted"`. With another user still there, nothing is aborted (`one of two scopes stopped: signal aborted: false`).
- A timer removes the entry `gcTime` later (default 300 000 ms; `false` or `Infinity` never). SOURCE `src/query-store.ts:434-445`. RAN `p02`: `t+299999 still in the cache: true`, `t+300000 … in the cache: false`. With `gcTime: 0` the next user starts from nothing (`a new user sees: {status: "pending", asyncStatus: "loading"…`).

**Is an inactive entry refetched by anything?** Only on request. RAN `p02`: `60 s inactive: fetches: 1`; `invalidateQueries(filter): fetches: 1 | {when: 0, stale: true, active: false…}`; `invalidateQueries(filter, 'all'): fetches: 2`. The auto-refetch and retry plugins both check `entry.active` before fetching (SOURCE `plugins/auto-refetch/src/auto-refetch.ts:72`, `plugins/retry/src/retry.ts:167`).

## 3. R3 and R4. Freshness, triggers, polling

**Freshness.** `stale` is a getter computed from the wall clock when it is read; it is not reactive. SOURCE `src/query-store.ts:354-356`: `return !this.options || !this.when || Date.now() >= this.when + this.options.staleTime`. `staleTime` defaults to 5 000 ms (`src/query-options.ts:289`). `when` is set by every state write, a failure included (`src/query-store.ts:800-801`).

**What reads again, and when.** All of these go through `refresh()` (fetch only if stale or in error) unless the option says `'always'`, which uses `refetch()`:

- A component mounting (`refetchOnMount`, default `true`). RAN `p03`: `t+4999 unmounted, mounted again 4 999 ms after the data: fetches: 1`; `t+5000 mounted again 5 000 ms after the data: fetches: 2`. `'always'`: `mounted again while fresh: new fetches: 1`. `false`: `mounted again while stale (10 s old): fetches: 1` (none added), though a first mount with nothing held still fetches (`src/use-query.ts:308-313`).
- A key or `enabled` change (the watcher, `src/use-query.ts:266-283`).
- The tab becoming visible (`refetchOnWindowFocus`) and the `online` event (`refetchOnReconnect`). RAN `p03`: `visible again 1 s after the data (fresh): fetches: 1`; `visible again while stale: fetches: 2`; `'online' event while stale: fetches: 3`. Each `useQuery` call installs its own two listeners (`src/use-query.ts:320-341`); two components on one key start one fetch because the second `refresh()` joins (`fetches started by the event (two listeners, refresh joins): 1`).

**Nothing in core reads on a period.** RAN `p03`: `while mounted and stale, nothing refetches on its own: 60 s later` … `fetches: 2 | {… stale: true, active: true…}`. Where I looked: `src/` for `setInterval` (no match) and `setTimeout` (only the two gc timers, `src/query-store.ts:441`, `src/mutation-store.ts:377`).

**The auto-refetch plugin.** One `setTimeout` per entry, set again each time a fetch of that entry settles; the delay is `staleTime` (`autoRefetch: true`), a number, or a function of the state. It calls `fetch`, not `refresh`. SOURCE `plugins/auto-refetch/src/auto-refetch.ts:65-77` and `107-117`.

- RAN `p03`: `fetch starts (ms): 0, 5000, 10000, 15000, 20000`.
- The period counts from when a fetch settles, so a slow fetch stretches it: `a slow fetch (3 s) with autoRefetch: 5 000` → `0, 8000, 16000, 24000`.
- **No shared clock.** Two entries first fetched 2 s apart stay 2 s apart: `a@0  b@2000  a@12000  b@14000  a@24000  b@26000`.
- **It runs in a hidden tab.** `fetches in 15 s with the tab hidden: 3`. Where I looked for a visibility check: `plugins/` and `src/` for `visibility` and `hidden` (only the listener in `src/use-query.ts:321-323`).
- It stops when the entry is inactive: `fetches in 20 s after unmount: 0`.

**A hook for one beat.** There is no clock to configure, but one call reads every active entry again: `queryCache.invalidateQueries()` with no filter. RAN `p12`: `invalidateQueries() with no filter: fetches added: a+1 b+1 c+0 off+0 (a, b active; c inactive; off disabled)`. It cancels whatever is in flight first (question 4). The gentler loop, `refresh(entry)` over `getEntries({active: true})`, fetches only stale entries and does not look at `enabled` (`a+0 b+0 c+0 off+1`). Question 12 says what a plugin would hook.

## 4. R5. A fetch in flight when the app invalidates

**Answer.** `invalidate` cancels. The in-flight fetch is aborted and the entry forgets it; if the entry is active (and enabled) a new fetch starts at once; if not, nothing starts and the entry is left marked stale. A result of the cancelled fetch cannot land afterwards, whether or not the query function honours the abort signal. What decides is the identity of the entry's `pending` object, nothing else: there is no counter, and the two timestamps (`entry.when`, `pending.when`) take no part.

**The code**, SOURCE `src/query-store.ts`:

```ts
// 641-646
const invalidate = action((entry: UseQueryEntry) => {
	entry.when = 0; // "will force a fetch next time"
	cancel(entry); // "ignores the pending query"
});
// 764-770
const cancel = action((entry: UseQueryEntry, reason?: unknown) => {
	entry.pending?.abortController.abort(reason);
	entry.asyncStatus.value = 'idle';
	entry.pending = null;
});
```

`invalidateQueries` (473-488) does `invalidate(entry)` for every match, then `fetch(entry).catch(() => {})` for those that are active (or all, with `'all'`) and enabled. `fetch` (684-755) aborts any pending call, makes a new `pendingCall` object, and every settle path asks whether it is still the entry's:

```ts
// 707-716
.then((data) => {
  pendingCall.settled = true
  if (pendingCall === entry.pending) { setEntryState(entry, { data, error: null, status: 'success' }) }
  return entry.state.value
})
```

The `catch` (718-737) and `finally` (738-749) branches carry the same `pendingCall === entry.pending` test. `refresh` (659-676) is one condition: `if (entry.state.value.error || entry.stale) return entry.pending && !entry.pending.abortController.signal.aborted ? entry.pending.refreshCall : fetch(entry, options)`, else `return entry.state.value`. `setEntryState` (794-806) is two assignments and a gc reschedule: `entry.state.value = state; entry.when = Date.now()`. `pending.when` ("When was this `pending` object created", line 70) is written at line 750 and read nowhere: I searched `src/`, `plugins/`, `devtools/` and `nuxt/` for `pending.when`, `pending?.when` and `pendingCall.when`, no match.

**Probes**, RAN `p04`:

- **A. Active entry.** Fetch #2 is in flight, then `invalidateQueries`: `#2 signal aborted: true`, `a third call was made: true`, `entry.pending is a new object: true`. `#2 resolves late` leaves the reader at `data: "v1"`, `asyncStatus: "loading"`. `#3 resolves` gives `data: "NEW"` … `stale: false`.
- **B. The other order** (#3 first, then #2): `#2 resolved after it: … data: "NEW"`.
- **C. A query function that rejects on abort.** Same outcome for the entry; a caller that had joined the cancelled fetch gets the rejection: `queryCache.refresh(entry) that had joined #1: rejected AbortError(The operation was aborted.)`.
- **D. Inactive entry, never loaded** (a prefetch in flight): `invalidateQueries` leaves `status=pending asyncStatus=idle {when: 0, stale: true, active: false, pending: null}`, `calls made: 1`. `#1 resolves late: status=pending data=undefined`.
- **E. Inactive entry holding data.** The late result is dropped (`data="v1" {when: 0, stale: true…}`); the next user sees the old data and a fetch in the same tick (`a new user, same tick: {status: "success", asyncStatus: "loading", data: "v1"…`), then `NEW`.
- **K. Active but `enabled: false`:** invalidated, never refetched, even with `'all'` (`calls: 1 | {when: 0, stale: true, active: true, pending: null}`).

So after an invalidation the in-flight result is never shown as fresh: **the answer to "can it still land and be shown as not stale" is no.** Compared with our counter, the rule is blunter: every invalidation cancels and restarts, including a fetch that began after the write. Two invalidations in a row are two fetches (RAN `p11`, "a refetch awaited by a mutation is replaced…": `calls: 3`).

**`refresh()` against `refetch()`** (SOURCE `src/query-store.ts:659-676` and `684-755`; `src/use-query.ts:179-191`):

| Entry is                                                         | `refresh()`                                       | `refetch()`        |
| ---------------------------------------------------------------- | ------------------------------------------------- | ------------------ |
| fresh, nothing in flight                                         | returns the state held, no fetch                  | fetches            |
| fresh, a fetch in flight (someone called `refetch`)              | returns the state held **at once**, does not wait | aborts it, fetches |
| stale or in error, nothing in flight                             | fetches                                           | fetches            |
| stale or in error, a fetch in flight, not aborted                | **joins it** (returns its promise)                | aborts it, fetches |
| stale or in error, the pending call was aborted (last user left) | fetches (2.0.0, #683)                             | fetches            |

RAN `p04` G: `stale, two refresh() calls: fetches: 1`; `fresh, refetch() in flight, then refresh()` → `refresh() returned at once, with what is held: resolved {data: "v2"…}` while `refetch() still: still pending`. H: `refresh() then refetch(): calls: 2 | #2 aborted: true`; `#2 resolves` leaves `data: "v1"`; `#3 resolves` gives `data: "from #3"`.

**Three ways a read that began before a write does land as fresh.** None goes through `invalidateQueries` with a refetch.

- The app calls `refresh()` instead of invalidating. `refresh` joins by "stale and pending", with no notion of when the pending call began. RAN `p04` I: `refresh() after the write: calls: 1 (joined the one begun before)`, then `data: "READ BEFORE THE WRITE"` … `stale: false`.
- `setQueryData` does not cancel. RAN `p04` J: `setQueryData: … data: "OPTIMISTIC"`, then `the fetch lands: … data: "READ BEFORE THE WRITE"`. The docs' optimistic recipe calls `cancelQueries` for this reason (question 11).
- `invalidate(entry)` alone, or `invalidateQueries(filter, false)`, on an active entry cancels and starts nothing: the reader stays on the old value with `asyncStatus: "idle"` until some trigger. (Here the old read does not land; the old value simply stays.) RAN `p04` F: `#2 resolves; 60 s later: … data: "v1" … {when: 0, stale: true, active: true, pending: null} calls=2`. DOCS https://pinia-colada.esm.dev/guide/query-invalidation.html (`docs/guide/query-invalidation.md:40`): "a query that was loading stops and does not restart until something refreshes it".

**What the caller of a superseded fetch is told.** Its promise resolves with whatever the entry holds when its own query function settles, which is the old value. RAN `p04` A: `the promise of the refresh() that started #2: resolved {data: "v1", error: null, status: "success"}` while #3 was still loading. Question 11 shows what this does to a mutation that awaits its invalidation.

## 5. R6. A failed fetch

**Core.** The error is stored beside the data already held; nothing retries. SOURCE `src/query-store.ts:727-731`: `setEntryState(entry, { status: 'error', data: entry.state.value.data, error })`.

- First fetch fails. RAN `p05`: `status: "error", asyncStatus: "idle", data: undefined, error: Error(boom 1)`; `120 s later: calls: 1 (nothing retries)`.
- A refetch fails after a success: `status: "error", asyncStatus: "idle", data: "v1", error: Error(boom 2)`. There is no option to hide the older value.
- `refresh()` on an entry in error always fetches, whatever `stale` says (`src/query-store.ts:668`). During it the old error stays: `status: "error", asyncStatus: "loading" … error: Error(boom 1)`. A success clears it.
- A failure sets `when`, so an errored entry reads `stale: false` for `staleTime` (RAN `p05`: `entry.when after the failures is the time of the failure… stale: false`).

**The retry plugin.** Defaults: two retries after the first failure (three calls), waiting 1 000 ms then 2 000 ms (`2 ** attempt * 1000`, capped at 30 000). SOURCE `plugins/retry/src/retry.ts:40-59`: `return count < 2`. RAN `p05`: `5 min later: fetch starts (ms): 0, 1000, 3000`.

- **While retries remain, the error is hidden from the reader.** The plugin puts the pre-fetch state back and keeps the error in its own ref (SOURCE `plugins/retry/src/retry.ts:162-165`: "revert to pre-fetch state so the error is only visible via retryError"). RAN `p05`: `after the first failure: {status: "pending", asyncStatus: "idle", data: undefined, error: null…`, `plugin state: {isRetrying: true, retryCount: 1, retryError: Error(boom 1)}`. With an older value: `status: "success" … data: "v1", error: null` and the same plugin state.
- **After the retries are used up** the entry is in error and nothing retries again: `status: "error" … error: Error(boom 3)`, unchanged five minutes later. A later mount, focus, reconnect, invalidation or manual call starts over with the count reset (`plugins/retry/src/retry.ts:129-133`).
- A retry is dropped when the entry is inactive or disabled at the moment its timer fires (`calls 10 s after the scope stopped: 2`), and by `cancel`/`remove`; an invalidation in the wait starts a new fetch and a new series (`fetch starts (ms): 0, 500, 1500, 3500`). The timers do not look at tab visibility.

## 6. R7. A reactive key changes

**The reader moves to the new key's entry in the same tick**; the fetch starts in the next flush, when the watcher runs. `entry` is a computed over the options; `state` reads through it (SOURCE `src/use-query.ts:158-171`, `193-201`).

- RAN `p06`, no placeholder: `id = 2, same tick: {status: "pending", asyncStatus: "idle", data: undefined…`, `fetches started in the same tick: 0`, `after the flush: {status: "pending", asyncStatus: "loading"…`. The old entry goes inactive and its fetch, if any, is aborted (`#2 (for id 2) aborted when its only user left: true`).
- Back to a cached key: the data is there at once (`back to id = 1, same tick (cached, fresh): … data: "user 1"`), with a refetch if stale (`after the flush: {status: "success", asyncStatus: "loading", data: "user 1"…`).

**`placeholderData`** is a value, or a function of the previous entry's data, shown only while the new entry has never loaded. It lives on the entry beside the real state, which stays `pending`. SOURCE `src/query-store.ts:571-580`, `205-209`; `src/use-query.ts:193-201`.

- RAN `p06`: `id = 2, same tick: {status: "success", asyncStatus: "idle", data: "user 1"… isPlaceholderData: true}`, `the entry itself: status=pending data=undefined`.
- It chains: a third key while the second is loading still shows the first's data.
- **While the placeholder shows, `status` says `success`.** `isPlaceholderData` is the only thing that tells it from a loaded value.
- When the read fails the placeholder is gone and nothing is shown: `the fetch for id 3 fails: {status: "error" … data: undefined, error: Error(boom)…`; `values data took: "user 1" -> undefined`.

**The delay plugin delays the loading flag, not the fetch.** It swaps the entry's `asyncStatus` ref for one that waits 200 ms before saying `loading`. SOURCE `plugins/delay/src/delay.ts:55-68`. RAN `p06`: `t+0 same tick: fetch started: true | asyncStatus=idle isLoading=false isDelaying=true`; `t+200: asyncStatus=loading isDelaying=false`; `a refetch that takes 100 ms: asyncStatus never said loading`.

**No debounce of the fetch.** Where I looked: `src/` and `plugins/` for `debounce` and `throttle`. The only matches are the cache persister's write throttle and a TODO (`src/data-state.ts:65`: "`paused`: waiting to be run e.g. offline, debounce/throttle, etc"). What exists is the batching of Vue's scheduler: changes in one tick are one fetch, a change per flush is a fetch each. RAN `p06`: `1 -> 2 -> 3 -> 4 in one tick` → `fetches started for ids: 1, 4`; `one change per flush: … 1, 4, 5, 6, 7`. An app debounces the ref the key reads.

## 7. R8. Dropping data at once and reading again

No single call does it. What each existing call does, RAN `p07`:

- **`invalidateQueries`**: keeps the data, refetches. `same tick: {status: "success", asyncStatus: "loading", data: "v1"…`.
- **`queryCache.remove(entry)`** on an active entry: warns, takes the entry out of the map, and leaves every reader holding the removed entry. `[console.warn] [PINIA_COLADA_R0010] Cannot remove an active query entry.`; `same tick: the reader: {status: "success" … data: "v1"…`; `after a flush: fetches: 1`. A second user of the key gets a new entry and the first never follows: `after an invalidation: second: "v3" | first "v1"`. DOCS https://pinia-colada.esm.dev/advanced/query-cache.html (`docs/advanced/query-cache.md:55`): "Components that use an entry keep a reference to it, even after it is removed from the cache, so they keep showing its data."
- **`setQueryData(key, undefined)`**: `status: "success" … data: undefined`, fresh, no fetch (`fetches after it: 0`). `setQueryData` always writes `success` (SOURCE `src/query-store.ts:853-858`).
- **By hand**, three calls: `cancel(entry)`, `setEntryState(entry, {status: 'pending', data: undefined, error: null})`, `fetch(entry)`. The reader sees `status: "pending", asyncStatus: "idle", data: undefined`, then `loading`; a fetch begun before the drop is ignored (`the fetch begun before the drop resolves: {status: "pending", asyncStatus: "loading", data: undefined…`). `streamedQuery` uses the same write for its `reset` mode (SOURCE `src/streamed-query.ts:127`: `queryCache.setEntryState(entry, { status: 'pending', data: undefined, error: null })`).
- **A version in the key**, bumped: the reader moves to a new empty entry in the same tick (`same tick: {status: "pending", asyncStatus: "idle", data: undefined…`). The old entry stays in the cache until `gcTime`.

## 8. R9. Identity

**No structural sharing.** Every successful fetch replaces the state object and the data. RAN `p08`: `same object after an equal refetch: false`, `same nested object: false`, `watch(data) ran: 2 times (once per fetch)`, `watch(() => data.coll) ran: 2 times`. Where I looked: `src/` and `plugins/` for `structural`, `isEqual`, `deepEqual`, `replaceEqualDeep` (no match in code). It is deliberate. DOCS https://pinia-colada.esm.dev/cookbook/migration-tvq.html: "**This is not the case in Pinia Colada** as it uses Shallow Refs to store data to get the best performance and simply replaces the value after each successful query."

**Bigints** are fine as data (`data holds bigints: {debt: 1000000000000000000000n…`) and fail wherever the library serialises: keys (question 1) and the SSR/persister path (`JSON.stringify(serializeQueryCache()) with bigints throws: TypeError(JSON.stringify cannot serialize BigInt.)`). The persister plugin takes `stringify` and `parse` options (SOURCE `plugins/cache-persister/src/cache-persister.ts:126,133`).

## 9. R10. Dependent queries and the imperative forms

**A query whose key comes from another's data** is written with a getter key and `enabled`. RAN `p09`: while the first loads, the second shows `status: "pending", asyncStatus: "idle"` with `fetches of b: 0`; when it lands, `b asked for: ["troves","0xabc"]`. Three things to know:

- The disabled key is ensured too, and leaves a never-fetched entry behind: `entries: ["account"]  ["troves",null]`, later `["troves",null] active=false status=pending`.
- When the first query brings a different value, the second flips to an empty entry (`a brought another address: b: {status: "pending", asyncStatus: "loading", data: undefined…`) unless it has `placeholderData`.
- Turning `enabled` off does not abort a fetch in flight (`disabled again while loading: aborted: false`).

**The imperative forms**, RAN `p09` "what each imperative form returns":

| Call                                   | Does                                           | Resolves with                                                                                                | Rejects                                                                                           |
| -------------------------------------- | ---------------------------------------------- | ------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------- |
| `q.refresh()`                          | fetch if stale or in error, join a pending one | the entry's state (`{data, error, status}`); on failure the error state                                      | never, unless `refresh(true)`                                                                     |
| `q.refetch()`                          | always fetch, abort a pending one              | the same                                                                                                     | never, unless `refetch(true)`                                                                     |
| `queryCache.refresh(entry)`            | as `q.refresh()`                               | the state                                                                                                    | when its fetch fails (`rejected Error(boom again)`)                                               |
| `queryCache.fetch(entry)`              | as `q.refetch()`                               | the state                                                                                                    | when the fetch fails (`rejected Error(boom)`); on an entry with no options (`PINIA_COLADA_R0004`) |
| `queryCache.ensure(options)`           | makes or finds the entry, no fetch             | the entry, synchronously (`status=pending {when: 0, stale: true, active: false, pending: null}               | fetches 0`)                                                                                       | throws on an empty key (dev) |
| `queryCache.invalidateQueries(filter)` | question 4                                     | an array, one item per matched entry (the refetched state, or `false`/`undefined` where nothing was fetched) | never (2.0.0)                                                                                     |

The prefetch recipe in the docs is `await queryCache.refresh(queryCache.ensure(options))` (SOURCE `docs/guide/queries.md:254`). An entry nobody uses is collected `gcTime` after its data lands (`an entry nobody uses, gcTime after its data: false`).

**Against our two forms.** "What is held, or wait for one" is `queryCache.refresh(entry)`, with the differences that it also fetches when the held value is stale, and returns a held fresh value without waiting even while a `refetch` is in flight. "The value as it is now, always a new read" is `queryCache.fetch(entry)`. RAN `p09`: `refresh(entry) during the first fetch: new fetches: 0`; `fetch(entry) while fresh: new fetches: 1`. A superseded call of either resolves with the old state (question 4).

## 10. R11. The twelve situations

RAN `p10`. Columns are what a `useQuery()` result shows; `when`, `stale`, `active` are on the entry (`queryCache.get(key)`), are not reactive, and are not on the result.

| Ours                                                                               | `status` | `asyncStatus` | `data`    | `error` | `isPlaceholderData` | entry `when` / `stale` / `active` |
| ---------------------------------------------------------------------------------- | -------- | ------------- | --------- | ------- | ------------------- | --------------------------------- |
| 1 nothing asked for (`enabled: false`)                                             | pending  | idle          | undefined | null    | false               | 0 / true / true                   |
| 2 asked, never read, nobody watches (`ensure()`, read by `useQueryState`)          | pending  | idle          | undefined | null    | n/a                 | 0 / true / false                  |
| 3 first read running                                                               | pending  | loading       | undefined | null    | false               | 0 / true / true                   |
| 4 waiting for typing to stop (no such state; nearest: the tick after a key change) | pending  | idle          | undefined | null    | false               | (no entry yet)                    |
| 5 a value, no read: fresh                                                          | success  | idle          | v1        | null    | false               | set / false / true                |
| 5 a value, no read: too old                                                        | success  | idle          | v1        | null    | false               | set / true / true                 |
| 5 a value, no read: invalidated, not refetched                                     | success  | idle          | v1        | null    | false               | 0 / true / true                   |
| 6 a value, a newer read running                                                    | success  | loading       | v1        | null    | false               | 0 / true / true                   |
| 7 a value of other arguments, own read running                                     | success  | loading       | previous  | null    | **true**            | 0 / true / true                   |
| 8 failed, nothing, no read                                                         | error    | idle          | undefined | Error   | false               | set / false / true                |
| 9 failed, nothing, retry running                                                   | error    | loading       | undefined | Error   | false               | set / false / true                |
| 10 failed, older value, no read                                                    | error    | idle          | older     | Error   | false               | set / false / true                |
| 11 failed, older value, retry running                                              | error    | loading       | older     | Error   | false               | set / false / true                |
| 12 terms dropped, nothing (by hand)                                                | pending  | idle          | undefined | null    | false               | set / false / true                |

`isPending` is `status === 'pending'` and `isLoading` is `asyncStatus === 'loading'` in every row. `refresh` is the same function in every row.

**Which of ours it tells apart.** 3, 5, 6, 7, 8, 9, 10, 11 are each distinct on the result: two axes (`status` × `asyncStatus`), plus `data !== undefined` for 8/9 against 10/11, plus `isPlaceholderData` for 7 against 6.

**Which it cannot.**

- 1, 2, 4 and 12 all read `pending` + `idle` + nothing. So do a first read that was cancelled (`first read cancelled… status=pending asyncStatus=idle`, and `fetches 60 s later: 1`: nothing restarts it) and, with the retry plugin, the wait between attempts. 1 and 2 differ only by `entry.active`; 12 by nothing that survives (its `when` is merely whatever the hand-written reset left).
- 12 while reading again is 3.
- 8/9 against 10/11 rests on the data being defined, not on a status.

**What it tells apart that ours cannot.**

- **Inside situation 5:** fresh, too old and invalidated differ on the entry (`stale`, and `when === 0` for invalidated). Not on the `useQuery` result, and not reactively; the TanStack-compat plugin adds an `isStale` computed that only recomputes when the state changes (SOURCE `plugins/tanstack-compat/src/tanstack-compat.ts:106`: "entry.stale getter depends on non-reactive entry.when").
- **Waiting to retry against retrying**, with the retry plugin: `isRetrying`, `retryCount`, `retryError` (`retry plugin, waiting between attempts (nothing held): status=pending asyncStatus=idle … isRetrying=true retryCount=1 retryError=Error(boom 1)`). The price is that the error is not in `error` during the wait.
- **A placeholder that is not a carried-over value** (`placeholderData: 'PLACEHOLDER'` on a first load: `status=success asyncStatus=loading data="PLACEHOLDER" … isPlaceholderData=true`), and `initialData` (a real `success` with no fetch).
- **`isDelaying`** with the delay plugin.

**The earlier claim, "the only one read whose model tells all six cases apart".** It holds for the six as listed: nothing asked = `pending`/`idle`, nothing yet = `pending`/`loading`, value = `success`/`idle`, value + refreshing = `success`/`loading`, error with nothing = `error` + `data` undefined, error with older value = `error` + `data`. Two qualifications: `pending`/`idle` does not mean only "nothing asked" (the list above), and the last two cases are told apart by the data, not by a state name. I did not compare it with the other libraries, so "the only one" is not something this group checked.

## 11. Mutations and the write side

**Shape.** `useMutation({ mutation, onMutate, onSuccess, onError, onSettled, key?, gcTime? })` returns `mutate` (never rejects), `mutateAsync`, `reset`, and the same two axes as a query plus `variables`. Each call makes its own entry in a mutation cache, keyed by a number, findable by an optional key (RAN `p11`: `entries: #1 key=["save", 1] vars=1 status=success  #2 key=["save", 2]…`). Hooks exist per mutation and globally (`mutationOptions`), global first.

**Order and timing.** RAN `p11`: `global onMutate -> onMutate(x) ctx.fromGlobal=1 -> mutation(x) ctx={fromGlobal: 1, fromLocal: 2, signal: true} -> global onSuccess -> onSuccess(done) status=pending -> global onSettled -> onSettled(done, undefined) status=success asyncStatus=loading`. So `status` turns `success` after `onSuccess` returns, and `asyncStatus` turns `idle` after `onSettled` returns. SOURCE `src/mutation-store.ts:494-505`, `531-532`. Every hook is awaited.

**How the docs say to invalidate.** In `onSettled`, with a key filter, by hand. DOCS https://pinia-colada.esm.dev/guide/query-invalidation.html: "You can use the `onSettled` callback to invalidate queries after the mutation completes." There is no declared link between a mutation and the queries it changes; nothing like a recipe's tags. Where I looked: `src/mutation-options.ts` (no `invalidates`-like option) and `src/mutation-store.ts`. (A comment at `src/mutation-options.ts:162` says a successful mutation "will invalidate the mutation with the same key and refetch it"; no code does that.)

**Awaiting it holds the mutation.** DOCS, same page: "The mutation will resolve/reject after the related queries have been fetched again". RAN `p11`: after the mutation function resolved, `status=success asyncStatus=loading`, `mutateAsync: still pending`; after the refetch landed, `asyncStatus=idle`, `mutateAsync: resolved "created"`. Not awaited, the mutation settles first (`refetch still in flight: true`).

**Compared with our W2 (a promise that settles when the reads that followed have landed), four differences, all RAN `p11`:**

- It covers only entries that were active when it ran: `refetches: active entry: 1, inactive entry 0 ({when: 0, stale: true, active: false…})`.
- It is opt-in per mutation: the hook must return the promise.
- A failed refetch does not fail or hold the mutation (2.0.0): `mutateAsync: resolved "created"`, query `status: "error"`.
- **It can settle before the data is new.** If something else invalidates or refetches the same entry meanwhile, the awaited fetch is the cancelled one, and its promise settles when its own query function does: `the cancelled call resolves: the mutation: status=success asyncStatus=idle`, `mutateAsync: resolved "created" (while call #3 is still in flight)`, `the query holds: ["a"]`.

**Optimistic updates** are written by hand in the hooks: `onMutate` reads the old value, writes the new one with `setQueryData`, calls `cancelQueries`, and returns both; `onError` puts the old one back if the cache still holds the optimistic object; `onSettled` invalidates. DOCS https://pinia-colada.esm.dev/guide/optimistic-updates.html: "we cancel (without refetching) all queries that depend on the todo list to prevent them from updating the cache with an outdated value". RAN `p11`: `optimistic: … data: ["a", "b"]`; `the read begun before onMutate resolves: ["a", "b"] (cancelQueries dropped it)`; `the mutation fails: rolled back, refetching: … data: ["a"]`. The docs offer a second way with no cache write: show the mutation's `variables` while it is loading.

**What is not there.** No notion of a transaction: no hash, receipt, replacement, or "do not send twice". A second `mutateAsync` on the same `useMutation` runs concurrently and the reader follows the latest call (RAN `p11`: `first resolved after it: … data="second done"`). No sequence of mutations as one piece of work. Where I looked: `src/use-mutation.ts`, `src/mutation-store.ts`, `src/define-mutation.ts`, `src/streamed-mutation.ts`.

## 12. The plugin system

**What a plugin is.** A function called once with `{ queryCache, pinia, scope }` (SOURCE `src/plugins/index.ts:8-24`, `src/pinia-colada.ts:70-77`). It has one mechanism: Pinia's `$onAction` on the query cache and the mutation cache, which gives the action's `name`, its `args`, and `after`/`onError` callbacks. The caches are written so that their internal calls go through wrapped actions too (SOURCE `src/query-store.ts:37-39`: "the point of having all functions within the store is to allow plugins to hook into actions").

**Which actions.** RAN `p12`, one life of a query:

```
useQuery():            ensure, create, extend, track, track, refresh, fetch
the fetch resolves:    setEntryState
invalidateQueries():   invalidateQueries, getEntries, invalidate, cancel, fetch
setQueryData():        setQueryData, setEntryState
scope.stop():          untrack
gcTime passes:         remove
```

All sixteen query-cache actions seen: `cancel, create, ensure, extend, fetch, get, getEntries, getQueryData, invalidate, invalidateQueries, refresh, remove, setEntryState, setQueryData, track, untrack` (the store also has `cancelQueries`, `setQueriesData`, `ensureDefinedQuery`, not exercised). Mutation cache: `create, ensure, extend, mutate, setEntryState` seen; it also has `remove, getEntries, untrack, cancel, get, ensureDefinedMutation`. A plugin also has `entry.ext`: whatever it puts there during `extend` appears on every `useQuery()` result as a ref (SOURCE `src/use-query.ts:204-218`; RAN `p12`: `q.blockNumber before the data: null`, `q.blockNumber after setEntryState: 123`), and it can add options by TypeScript module augmentation and read them from `entry.options`.

**What the official plugins do with it** (SOURCE, each plugin's `src/`):

- **auto-refetch**: `ensure` and `fetch` (after) to set a timer in `entry.ext`; `remove` to clear it.
- **retry**: `extend` to add three refs; `fetch` (after and onError) to rewrite the state and schedule; `cancel`/`remove` to clear.
- **delay**: `extend`, to replace `entry.asyncStatus` with a `customRef`.
- **cache-persister**: `setEntryState`, `setQueryData`, `remove` (after) to schedule a throttled write of every `success` entry; restores by calling `create` and writing into `caches`.
- **query-hooks** (in core): `fetch` (after, onError) for global `onSuccess`/`onError`/`onSettled`.
- **no-gc-ssr** (in core): `ensure` (after) to set `gcTime = false`.
- **tanstack-compat**: `extend`, to add twelve computed refs.
- **debug**: `fetch`, `refresh`, `setQueryData`, `invalidate`, to count and log.

**Could what our layer has be a plugin, without forking?** From the source, without writing them:

- **A shared block beat: yes.** The plugin owns the one timer or subscription and, on each beat, walks `queryCache.getEntries({ active: true })` and calls `queryCache.fetch(entry)` or `refresh(entry)`. It needs no hook for the beat itself; it would use `extend` to read a per-query option (a period, or "never") and it must check `enabled` and tab visibility itself, since `fetch` does neither (RAN `p12`: `fetch(entry) over getEntries({active: true}): … off+1 (a disabled entry is fetched too…)`). The existing auto-refetch plugin is the per-entry version of this.
- **A position stamp on each entry (block number, chain id): yes for showing it, with a gap for capturing it.** `extend` adds the refs to `entry.ext`; `setEntryState` (after) is "the canonical state-update choke point" (DOCS https://pinia-colada.esm.dev/plugins/writing-plugins.html) where the stamp is written. The gap: `setEntryState` receives only `(entry, state)`, so the position the read was made at has to travel some other way. The query function is handed `entry` in its context (SOURCE `src/query-options.ts:78-100`), so it can leave the position on the entry before it resolves; a superseded fetch that does so would write a stamp for data that is then dropped, so the stamp has to be held per pending call, not per entry. UNVERIFIED as a whole: I ran only the `ext` round trip.
- **Tags with a counter: partly.** Tags as a filter are already expressible: a tag list in `meta` (resolved once at entry creation, `src/query-store.ts:567`) and `invalidateQueries({ predicate: (e) => e.meta.tags?.includes(tag) })`. The counter rule ("a refresh joins a read in progress only when that read began after the latest transaction") is not reachable from a subscriber: an `$onAction` subscriber can observe `refresh` and change its arguments, but cannot make it take the other branch or return something else. It can be had by a different route: the plugin keeps its own count per tag, records the count on the pending call at `fetch`, and exposes its own function that calls `fetch` or returns `entry.pending.refreshCall` by comparing the two. That is a parallel API beside `refresh`, not a change to it. What invalidation already gives is the blunter rule: always cancel, always restart.
- **A per-chain dimension on every key: not cleanly.** No option exists (question 1). A subscriber can prefix the key in `ensure` by replacing the options argument (RAN `p12`), and would have to do the same for `getEntries` and `setQueryData`/`getQueryData` (`get` and `getQueryData` are plain functions that a subscriber sees only when they are called through the store object). Discarding a result that lands after the chain changed would be `cancelQueries()` on the change. The supported alternatives are app-side: a key factory that every key goes through, or one Pinia per chain.
- **One answer per call per block, a pinned block**: outside what the cache sees. The query function is opaque to it; these belong in the transport the query functions call.

## 13. T1. How Pinia Colada tests its cache

**Plain example tests.** Vitest with `@vue/test-utils`, happy-dom and fake timers; each test mounts a component or calls the store, does something, and asserts. The count in `src/` at the tag: `use-query.spec.ts` 118 tests, `infinite-query.spec.ts` 61, `define-query.spec.ts` 48, `use-mutation.spec.ts` 39, `mutation-store.spec.ts` 29, `query-store.spec.ts` 26, and smaller files; plugins: cache-persister 36, retry 27, auto-refetch 15, tanstack-compat 15, delay 6.

**No model, state machine or property-based test.** What I searched, over the whole repository outside `node_modules` and the lockfile: `fast-check`, `fc.assert`, `fc.property`, `jsverify`, `testcheck`, `xstate`, `state machine`, `property-based`, `model-based` (no match); `it.each`/`test.each`/`describe.each` (11 uses, all in `devtools/`); `package.json` devDependencies (none of those libraries). The nearest thing to generated cases is one loop over six abort reasons (`src/use-query.spec.ts:1874`).

**Three other kinds of test it does have**, which a library might want:

- **Memory tests** (`*.memory.spec.ts`, three files): mount, take a `WeakRef` to the entry state, unmount, pass `gcTime`, force a garbage collection, assert the ref is empty (SOURCE `src/use-query.memory.spec.ts:1-40`).
- **Type tests** (`*.test-d.ts`, 17 files), run as part of the test script.
- **Browser tests of hot reload** (`e2e/hmr/`, Playwright, three files).

## 14. The author's stated reasons where it differs from TanStack Query

The reasons I could find are in the documentation; I found no RFC or thread that argues the status axes or `refresh`/`refetch`. Where I looked: `docs/why.md`, `docs/cookbook/migration-tvq.md`, `docs/guide/queries.md`, `docs/guide/query-keys.md`, discussion 113, one web search for a maintainer statement (nothing beyond the docs).

- **Two status axes.** DOCS https://pinia-colada.esm.dev/guide/queries.html: "Technically, these two states could be combined into a single one but having them separate allows you to have more control over the UI and the logic of your application. For example, you might want to show a different loading message if the query is _pending_ (it hasn't ever resolved or rejected) or if it's _loading_". The axes are TanStack v5's `status`/`fetchStatus` renamed; the stated difference is one convention for both queries and mutations. DOCS https://pinia-colada.esm.dev/cookbook/migration-tvq.html: "Mutations also have an `asyncStatus` property and they match the query status values instead of having two different conventions".
- **`refresh` against `refetch`.** DOCS https://pinia-colada.esm.dev/guide/queries.html: "In practice, aim to use `refresh()` as much as possible because it will **reuse any loading request** and **avoid unnecessary network calls** based on `staleTime`. Use `refetch()` when you are certain you need to refetch the data, regardless of the current status." The migration guide maps TanStack's `refetch({ cancelRefetch: false })` to `refresh()`.
- **Keys.** DOCS https://pinia-colada.esm.dev/guide/query-keys.html: "One of the most powerful features of query keys is that they are hierarchical." The stated difference from TanStack Vue Query is that a key cannot contain refs; it is a getter. DOCS migration guide: "`key` cannot **contain** a `computed` or `ref`, instead, it expects the key to be of type `MaybeRefOrGetter`. In general, it simplifies keys handling".
- **No structural sharing.** DOCS migration guide: "TanStack implements a few rendering optimizations that are crucial in React but unnecessary in Vue. Pinia Colada does not implement these optimizations and instead relies on Vue's great reactivity system."
- **No `select`.** DOCS https://github.com/posva/pinia-colada/discussions/113 (read through a fetch tool that summarises, so the wording is relayed): the maintainer, 2024-11-19, "I'm actually not a big fan of `select`, I don't think it's needed for Vue" and "I would personally just write that logic within the `query` function."
- **A small core, the rest as plugins or app code.** DOCS https://pinia-colada.esm.dev/plugins/writing-plugins.html: "Pinia Colada's core is intentionally minimal." DOCS migration guide: "Many utilities provided by TanStack are not included in Pinia Colada to let users get familiar with the Query Cache and implement their own utilities as needed." Retry and interval refetch, core options in TanStack, are plugins here.
- **One way to do a thing.** DOCS migration guide, on `mutate(vars, { onSuccess })`: "to avoid _having multiple ways of doing the same thing_, use the `mutateAsync` method".
- **Defaults.** `staleTime` is 5 s, not 0 (DOCS migration guide; SOURCE `src/query-options.ts:289`).

The quotes from the docs site were read in the repository's `docs/` at the tag; the URLs are where those pages are served (two were fetched to confirm they load).

---

## Corrections to the earlier survey

- **Version.** 2.0.0 is the latest, published 2026-11-30. The earlier survey could not settle it.
- **"The only one read whose model tells all six cases apart."** True for those six, with the two qualifications in question 10: `pending` + `idle` is shared by five other situations, and "error with nothing" against "error with older value" is told by `data`, not by a state.
- **The retry plugin's own documentation is wrong in three places**, which anything relaying it will repeat. `docs/plugins/official/retry.md:34-35` says "`retry: number` retries that many times with no delay" and that a `retry` function may "Return `true` to retry immediately, a number to retry after a delay in milliseconds"; the option's doc comment (`plugins/retry/src/retry.ts:29`) says "Defaults to 3". SOURCE `plugins/retry/src/retry.ts:53-59,119-120,152-153,164`: the default is two retries, the delay always comes from `delay`, and a function's return is used only as a truth value. RAN `p05`: `retry: 2: fetch starts (ms): 0, 1000, 3000`; `retry: (count) => count < 2 ? 50 : false: fetch starts (ms): 0, 1000, 3000`.
- **The auto-refetch docs call it "an interval"** (`docs/plugins/official/auto-refetch.md:3`). It is a timeout re-armed when each fetch settles, so its period is the delay plus the fetch's duration (RAN `p03`: `0, 8000, 16000, 24000`).
- **"The mutation will resolve/reject after the related queries have been fetched again"** (the docs' wording) holds in the plain case and fails when the awaited fetch is superseded (question 11).

## What no question asked about, and a library like ours might want

- **Diagnostics with codes and a page each.** Every warning and thrown error is `PINIA_COLADA_Rnnnn` with a docs page (`docs/errors/`), through the `nostics` package: R0003 empty key, R0004 fetch on an entry with no options, R0006 mutating an entry already running, R0010 removing an active entry, R0011 nested `defineQuery`.
- **`entry.ext`**: a plugin's refs appear on every `useQuery()` result, typed through module augmentation of `UseQueryEntryExtensions`.
- **`useQueryState(key)`**: reading an entry reactively without becoming its consumer and without fetching.
- **The query function is handed its entry and the cache** (`{ signal, entry, queryCache }`), which is what lets `streamedQuery` write partial results into the entry while the fetch is still in flight, with three refetch modes (`reset`, `append`, `replace`).
- **`PiniaColadaQueryHooksPlugin`** ignores errors of fetches that never reached the entry (SOURCE `src/plugins/query-hooks.ts:73-77`: "skip errors that never reached the entry: the fetch was superseded by a newer one or aborted").
- **Filters by state** (`active`, `stale`, `status`, `predicate`) on every bulk call.
- **`initialDataUpdatedAt`** and the persister storing `when`, so restored data keeps its age.
- **Hot reload**: an entry is invalidated when a component using it is hot-replaced, told from a plain remount by comparing the `setup`/`render` function identities (SOURCE `src/query-store.ts:584-607`).
- **Memory tests with `WeakRef`** (question 13).
- **Codemods shipped in the package** (`codemods/rules`, ast-grep) for its own breaking changes.

---

## What Pinia Colada does that our layer, as the brief describes it, does not

Observations, each with its evidence above; not recommendations.

1. **Hierarchical keys and filters**: one call addresses a subtree of entries by key prefix, partial object, activity, staleness, status or predicate (question 1). Ours keys by reader and arguments and invalidates by tag.
2. **Writing into the cache**: `setQueryData`, `setQueriesData`, and with them optimistic updates and rollback (question 11). The brief names no way to set a value's content.
3. **`initialData` and `placeholderData` as an arbitrary value**, not only the previous arguments' value (questions 6 and 10).
4. **Cancelling**: an `AbortSignal` handed to every query function and (2.0.0) every mutation, `cancel`/`cancelQueries`, abort when the last user leaves (questions 2 and 4). The brief does not describe cancelling by filter.
5. **Entries outlive their users**: `gcTime` keeps data for a later user, default five minutes; a user coming back sees the old value at once (question 2). Ours has an option that empties a key nobody watches; the brief does not say how long an unwatched value is otherwise kept.
6. **Refetch on tab focus and on reconnect** as triggers (question 3). Ours stops timers in a hidden tab; the brief names no trigger on return.
7. **A plugin mechanism**: every cache action observable, entries extensible with refs that reach the reader (question 12).
8. **Persistence and SSR**: serialise and hydrate the cache; a persister plugin (W5 says ours keeps nothing).
9. **Mutation state as a reactive thing with the same two axes**, a mutation cache with keys, global mutation hooks (question 11).
10. **A loading flag that waits** (delay plugin) and retry state as three refs (`isRetrying`, `retryCount`, `retryError`) (questions 5 and 6).
11. **Staleness and invalidation recorded on the entry** (`stale`, `when === 0`), which separates three cases inside our situation 5 (question 10).
12. **Streamed and infinite queries**; devtools; coded diagnostics; memory tests.

## What our layer does that Pinia Colada does not

Observations; "does not" means not in core or an official plugin at the versions above, with where I looked given in the question named.

1. **R1: no key to name.** Pinia Colada requires a hand-written key; one key with two different query functions silently shares an entry (question 1).
2. **C3: a dimension in every key.** No option; one cache per Pinia, or a subscriber rewriting arguments (question 1).
3. **R2: reading only while read.** Activity is ownership by a component or scope, never by an effect reading the value; a query in a store is active for good; nothing objects to a read nobody tracks (question 2).
4. **R3, C5: one clock.** No periodic read in core; the plugin keeps one timer per entry, drifting by each fetch's duration, with no shared beat and no pause in a hidden tab (question 3).
5. **R5: the counter.** Invalidation always cancels and restarts; `refresh` joins any pending fetch of a stale entry, whenever it began; nothing records when a fetch began relative to a write (question 4). The always-cancel rule gives the same guarantee for a read begun before the write, at the cost of also restarting reads begun after it. (The other half of R5, an unwatched value read when next watched, is present: `when = 0` on the inactive entry.)
6. **R6: retry on a schedule that never gives up.** Core never retries; the plugin stops after two retries and leaves the entry in error until something else asks (question 5). No option to hide the older value beside an error.
7. **R7: waiting for typing to stop.** No debounce (question 6).
8. **R8: dropping by tag at once and reading again.** Three calls by hand per entry, or a version in the key; `remove` on an active entry strands its readers (question 7).
9. **R9: keeping the object when the value is equal.** Every fetch replaces it, by design (question 8). Bigints cannot be in a key and break serialisation.
10. **R10: a value form that always waits for the value as it is now.** `fetch` is the nearest; the promise of a superseded call resolves with the old state (questions 4 and 9).
11. **R11: situations 1, 2, 4 and 12 as distinct**, and an error that stays visible while a retry waits (question 10).
12. **C1, C2, C4: everything about the chain.** One answer per call per block, the pinned block, where a value was read. The cache does not see inside a query function; a position stamp would be a plugin plus cooperation from each query function (question 12).
13. **S1: a pushed value.** `streamedQuery` consumes an async iterable to its end as one fetch; there is no subscription that is reopened on failure or silence. Where I looked: `src/streamed-query.ts`, and `src/` for `subscribe` and `WebSocket`.
14. **W1, W3, W4: seeing a transaction through, a request carried out later, a flow of steps.** A mutation is one awaited function with hooks (question 11).
15. **W2: reads follow the write, as a guarantee.** Awaiting `invalidateQueries` in `onSettled` gives it for active entries in the plain case, is opt-in, and can settle early when the fetch is superseded (question 11).
16. **A link from a write to what it changes.** Invalidation is written by hand in each mutation's hook, by key filter (question 11).
17. **T1: a model walked against the real thing.** Example tests only (question 13).

## What I could not verify

- The two third-party integrations said to generate keys (oRPC, Hey API): listed in the docs, not read.
- The position-stamp plugin sketched in question 12: only the `ext` round trip and the `setEntryState` hook were run.
- The exact wording of the maintainer's comments in discussion 113: read through a summarising fetch.
- The debug and tanstack-compat plugins: read, not run. The cache-persister plugin: installed and read, not run. The devtools and the Nuxt module: not read.
- `refetchOnWindowFocus` in a real browser: run against happy-dom's `visibilitychange`, with `document.visibilityState` set by the probe.
- The S1 absence search (`subscribe`, `WebSocket` in `src/`) was done by reading the files, not by a recorded grep; treat it as SOURCE by reading.

# web3state and its analogs: what was run and read

A spike, done 2026-12-02 on the branch `spike/web3state-analogs`. It compares `src/lib/web3state/` with the libraries that do part of the same job, by running them and reading their source at pinned versions. An earlier web survey (`.claude/plans/web3state-analogs.md`, local) named the analogs from documentation and search snippets; this round checks behaviour, and corrects that survey where it was wrong.

Nothing in `src/` changed. Everything of the spike is in this directory, so it can be removed as one piece.

## How it was made, and how far to trust it

- **Eight research agents**, one per group of analogs, each given `BRIEF.md` (the questions, taken from what our layer does, and the rules of evidence) and a list of its own questions. Each wrote probes into its own directory and returned findings, which I saved as that directory's `FINDINGS.md`.
- **61 probes**, each a plain script with a fake node, a fake fetcher or fake timers, and no network. I reran all of them myself; all pass and print what the findings quote. To rerun one group: `cd spikes/analogs/<group> && bun install && bun run probes`. Each group has its own `package.json` with exact versions and its own `bun.lock`; `node_modules` is not committed.
- **Every claim carries a mark** in the findings: RAN (a probe showed it), SOURCE (file, line and a quote at a pinned version), DOCS, or UNVERIFIED. This file gives the mark only where it is not RAN or SOURCE.
- **What I checked myself beyond rerunning:** viem's receipt wait (`node_modules/viem/actions/public/waitForTransactionReceipt.ts:386-446`), because one finding there touches our own layer. The other source quotes are the agents' and were not each reopened.
- **Our side** is cited by test: the layer's tests in `tests/unit/web3state/` show each thing this file says our layer does.

The groups, with what each covers:

| Directory             | Analogs                                                                                                                                                            | Probes |
| --------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------ |
| `tanstack/`           | `@tanstack/query-core` 5.108.4, `@tanstack/svelte-query` 6.4.7                                                                                                     | 10     |
| `pinia-colada/`       | `@pinia/colada` 2.0.0 and its plugins                                                                                                                              | 12     |
| `state-models/`       | Pinia Colada, RTK Query 2.16.0, Apollo Client 4.3.8, SWR 2.5.1, SvelteKit 3.4.0 `query`, Angular 22 `resource`, Solid 1 and 2, nanostores query, Farfetched, alova | 9      |
| `wagmi-viem-read/`    | `@wagmi/core` 3.6.9, `viem` 2.58.6: reads                                                                                                                          | 9      |
| `viem-write-ws/`      | the same two: the receipt wait, writes, EIP-5792, a Safe, the WebSocket transport                                                                                  | 7      |
| `trackers-flows/`     | Pulsar, useDApp, thirdweb 5, LI.FI SDK 4.13.0, Relay SDK 9.0.2, Across app SDK, Safe kits, Uniswap's and CoW's apps                                                | 6      |
| `block-position/`     | redux-multicall, Uniswap's interface then and now, ethers 6.17.0, Drift, ether-state, Solana kit 8.6.0, PAPI, dedot, The Graph, eRPC, eth-defi                     | 6      |
| `consistency-stamps/` | Datomic, XTDB, Convex, Replicache, Zero, InstantDB, Firestore, etcd, Kafka, Postgres, MongoDB, Spanner, Cosmos DB, sync engines, Relay                             | 2      |

## The verdict

No library covers the layer, and the earlier survey's verdict stands. What changed is how well each part is now known:

- **The read model has close analogs**, and each gets one or two of our rules right and misses the others. The four worth keeping in view are Pinia Colada, TanStack query-core, SWR and SvelteKit's `query`.
- **The chain position (a pinned block, a floor, a value that says where it was read) has one close EVM analog, `ether-state`**, a small library with no UI binding. wagmi, viem and ethers do none of it. Solana's kit and The Graph do the floor better than we do, because there the server enforces it.
- **Reads that follow a write, as a guarantee, exist in one system read: Convex.** No web3 library waits for reads to reach the mined block.
- **Seeing one transaction through has Pulsar; a flow has LI.FI.** Both are narrower than they looked in the survey.
- **Nobody tests a cache against a model.** Not TanStack, RTK Query, Apollo, SWR or Pinia Colada.

The round also found **five gaps in our own layer**, listed under "What this says about our layer" with the options for each. The third and the fifth were decided and closed the same day.

## The short-list

For each part of the layer: the analog that comes closest, what it has that we lack, and what it lacks. This is the list to reread before the layer is published as a library; the sections after it hold the evidence.

| Part of ours                         | Closest                 | What it has that we lack                                                                                                                 | What it lacks                                                                                                                            |
| ------------------------------------ | ----------------------- | ---------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------- |
| `Web3Value`, the state a reader sees | **Pinia Colada**        | two named axes (`status`, `asyncStatus`); `refresh()` against `refetch()`; writing into the cache; a plugin mechanism; keys with filters | a key nobody names, reading only while read, one clock, the retry that never gives up, debounce, a drop by tag, kept identity, the chain |
| `Web3Value`, the capability          | **TanStack query-core** | fresh against stale on the result, a paused read, an attempt count before an error is declared, `gcTime` as a duration                   | a guarantee after a write (six ways around it), a shared clock, a slow retry, the chain                                                  |
| `Web3Value`, the rule after a write  | **SWR** (SOURCE)        | nothing                                                                                                                                  | everything else of ours; it is the one library with our counter                                                                          |
| `Web3Value`, the Svelte idiom        | **SvelteKit `query`**   | `ready` beside `current`                                                                                                                 | a period, freshness, retry, an order between two responses                                                                               |
| Per-block call sharing               | none alive              |                                                                                                                                          | redux-multicall is archived; viem aggregates without merging                                                                             |
| The pinned block and the floor       | **ether-state**         | the pin by hash, a batch that proves its block                                                                                           | a UI binding, writes, a floor raised by a transaction                                                                                    |
| `Web3Subscription`                   | none                    |                                                                                                                                          | viem's socket never detects silence                                                                                                      |
| `Web3Transaction`                    | **Pulsar**              | a lookup by sender and nonce when the hash is forgotten, the wallet's own node asked, persistence                                        | it does not send, so its retry sends twice; reads                                                                                        |
| Reads that follow a write            | **Convex**              | one position for every query, enforced                                                                                                   | it owns its server; a chain client has to assemble the same from parts                                                                   |
| `Web3Flow`                           | **LI.FI SDK**           | resume from a saved route, a hook for accepting moved terms                                                                              | app-defined steps, a hold on pending transactions, a spent flow                                                                          |
| The model test                       | none                    |                                                                                                                                          |                                                                                                                                          |

## Reading

### After a write: can a read begun before it land as current?

The question our invalidation counter exists for. A read is in flight when a transaction is mined and the app invalidates.

| Library           | What happens to the read in flight                                                                                  | Can the earlier answer land as current?                                                                                                                                                                                                                             |
| ----------------- | ------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **ours**          | A refresh joins it only when it began after the latest transaction that changes the value; otherwise it is replaced | No (`calls.test.ts` "asks again after a transaction, and joins no request from before it"; `invalidation.test.ts` "is counted before any refresh runs")                                                                                                             |
| SWR               | Dropped when it began before or during a mutation, by a global counter taken at the write                           | No (SOURCE, not run)                                                                                                                                                                                                                                                |
| Pinia Colada      | `invalidateQueries` aborts it and starts a new one; an answer is written only from the newest call                  | No. Three routes around it: `refresh()` in place of invalidating, `setQueryData` without a cancel, `invalidate(entry)` alone                                                                                                                                        |
| TanStack          | Cancelled only when the call is made by name **and** the query already holds data                                   | **Yes, six ways**: a first load in flight; an unobserved query with a fetch in flight; one never fetched; `refetchType: 'none'`; `cancelRefetch: false`; a disabled observer. Any landing fetch clears the invalidated mark, and nothing records when a fetch began |
| wagmi             | TanStack's rule; viem is handed no abort signal                                                                     | Yes, as TanStack                                                                                                                                                                                                                                                    |
| RTK Query         | Left to finish and written, then a refetch                                                                          | Yes, shown until the refetch lands; a `refetch()` asked after the write resolves with the stale answer                                                                                                                                                              |
| Apollo            | The refetch joins it (default deduplication)                                                                        | **Yes, and it stays**                                                                                                                                                                                                                                               |
| nanostores        | The ask joins it                                                                                                    | Yes, and it stays                                                                                                                                                                                                                                                   |
| SvelteKit `query` | Both stay in flight; each response sets the value on arrival                                                        | Yes when it answers last (not run against a server)                                                                                                                                                                                                                 |
| Farfetched        | No invalidation in core; two starts both write                                                                      | Yes                                                                                                                                                                                                                                                                 |

TanStack's `invalidateQueries` also returns a promise for "the refetches have settled", which in the first-load case settles on the read that began before it. The survey's sentence "`cancelRefetch: true` is the nearest thing to our counter" was too kind.

Pinia Colada's rule is blunter than ours and gives the same guarantee: every invalidation restarts, including reads that began after the write. Ours keeps those.

### What a reader sees: the twelve situations

`BRIEF.md` lists the twelve situations a reader of our value can be in. For each library the findings hold a table of what its reader sees in each (`tanstack/` question 9, `pinia-colada/` question 10, `state-models/` question 1).

**What others tell apart that our six fields cannot:**

- **Fresh, too old, or changed by a write since** (inside our situation 5). TanStack: `isStale` on the result, with a timer that flips it. Farfetched: `$stale`. Pinia Colada: on the cache entry only, not reactive. redux-multicall: `syncing`, a boolean for "not from the latest block".
- **A read that is wanted and cannot run now.** TanStack: `fetchStatus: 'paused'` (offline, or a retry in a hidden tab).
- **An attempt that failed before an error is declared.** TanStack: `failureCount`, `failureReason`. Pinia Colada's retry plugin: `isRetrying`, `retryCount`, `retryError`.
- **When the error happened**, apart from when the value did. TanStack: `errorUpdatedAt`. RTK Query: `startedTimeStamp`, `fulfilledTimeStamp`.
- **"There is a value" as its own field.** SvelteKit: `ready`. Angular: `hasValue()`. Apollo 4: `dataState`.

**What ours tells apart that others cannot:**

- **Waiting for typing to stop** (4): no library read has a debounce or a state for it.
- **Dropped terms** (12): in TanStack a reset query is a query that never loaded; in Pinia Colada it reads like "nothing asked".
- **A failure with a retry running** (9, 11): TanStack wipes the error when a new fetch starts on a query with no data, and shows no error during retries inside one fetch. Apollo clears it. Pinia Colada, RTK Query and SvelteKit keep it, as ours does.
- **Where a value was read**: no result in any query library, wagmi's included, has a chain or a block.

**The survey's claim that Pinia Colada is "the only one whose model tells all six basic cases apart" is wrong.** RTK Query, Apollo and SWR tell the same six apart. What is Pinia Colada's own is that it names the two axes as two fields.

### The names others use

The table for this is in `state-models/FINDINGS.md`, question 2: one row per concept, one column per library. What it shows, as facts for the naming decision that is parked in `open-work.md`:

- **The held value** is `data` in seven libraries and `current` in one, SvelteKit's `query`. `current` is also the word of Svelte's own classes.
- **Two axes or one enum.** TanStack (`status`, `fetchStatus`), Pinia Colada (`status`, `asyncStatus`) and Apollo (`networkStatus` beside `dataState`) use two. Angular, Solid 1 and RTK Query's core use one enum.
- **Held-or-read against always-read** is `refresh()` against `refetch()` in Pinia Colada and `refresh` against `start` in Farfetched. TanStack is replacing `fetchQuery`, `prefetchQuery` and `ensureQueryData` (deprecated since 5.102.0) with one `query()` whose `staleTime` is the knob, and has no single call for "always a new read": `query({ staleTime: 0 })` joins a read in flight.
- **Our `refresh()` is the opposite of Pinia Colada's.** Theirs reuses what is fresh and joins what is pending; ours means "read now".
- **A value for the arguments now, against any value held**: RTK Query's `currentData` against `data` is the only pair of names for it. Elsewhere a flag says so (`isPlaceholderData`).
- **The same word means different things**: `isLoading` (first read in TanStack and SWR, any read in Pinia Colada and RTK's core), `refresh`, `pending`, `invalidate`, `idle`.
- **No library names** waiting for typing, or dropped terms.

### Watching, and when a read is made

|                          | What starts a read                                                     | The last user leaves                                            | Period                                                                                                         | Hidden tab                                                    |
| ------------------------ | ---------------------------------------------------------------------- | --------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------- |
| **ours**                 | an effect reading the value; a read in a derived no effect owns throws | reads stop; the value stays, or is emptied with `forgetUnshown` | once a block on one clock for every value, or its own, or none                                                 | no timer fires; a missed tick runs on return (`poll.test.ts`) |
| TanStack                 | an observer subscribing                                                | removed after `gcTime`, 5 min                                   | a timer per observer, restarted on every state change, so the period is the interval plus the fetch's duration | the timer fires, the fetch is skipped by default              |
| `@tanstack/svelte-query` | **being made**, for the component's life; reading plays no part        | `onDestroy`                                                     | as TanStack                                                                                                    | as TanStack                                                   |
| Pinia Colada             | ownership by a component or effect scope                               | removed after `gcTime`, 5 min                                   | none in core; the plugin keeps one timeout per entry, drifting                                                 | **runs**                                                      |
| RTK Query                | a subscription                                                         | removed after 60 s                                              | per subscription, lowest wins                                                                                  | runs unless opted out                                         |
| SWR                      | a mounted hook                                                         | the entry stays for good                                        | per hook, off by default                                                                                       | the fetch is skipped                                          |
| SvelteKit `query`        | the first read of any field, in an effect or not                       | garbage collection of the proxy                                 | none                                                                                                           |                                                               |
| viem `watchBlockNumber`  |                                                                        |                                                                 | half the block time, clamped to 0.5–4 s                                                                        | **runs**                                                      |

- **Nobody has one clock.** TanStack's two observers of one query with intervals of 10 s and 4 s fire only the 4 s one; one observer with a 10 s interval and a 3 s fetch fires every 13 s. The only seam is TanStack's `timeoutManager.setTimeoutProvider`. Pinia Colada could carry a shared beat as a plugin (`pinia-colada/` question 12).
- **Reading only while read is ours alone.** In the Svelte adapter of TanStack a query made at module level throws `effect_orphan`, and one made in an `$effect.root` stays subscribed after the root is destroyed.
- **What others have that we do not: a lifetime for what nobody watches.** `gcTime` is a duration; ours is forever or at once.

### Failure and retry

|                                        | A failed refresh leaves                                                                        | Retry                                                                 | After the retries                                                    |
| -------------------------------------- | ---------------------------------------------------------------------------------------------- | --------------------------------------------------------------------- | -------------------------------------------------------------------- |
| **ours**                               | the older value beside the error (`dropOnFailure` hides it)                                    | at the value's period; with none after 5, 15, 45 s, then every minute | never gives up while watched                                         |
| TanStack                               | the older value beside the error, once the retries are used up; `error` is null while retrying | 3, at 1, 2, 4 s                                                       | **nothing reads it again** until a mount, a refocus or a manual call |
| Pinia Colada                           | the older value beside the error                                                               | none in core; plugin: 2, at 1 and 2 s                                 | stops for good                                                       |
| SWR                                    | the older value beside the error                                                               | on, exponential from 5 s, no limit, not in a hidden tab               | goes on                                                              |
| RTK Query, Apollo, SvelteKit           | the older value beside the error                                                               | none                                                                  |                                                                      |
| Angular, Solid, Farfetched, nanostores | the value is lost or the read throws                                                           |                                                                       |                                                                      |

Pinia Colada's own documentation of its retry plugin is wrong in three places (default count, delay for a number, a function returning a delay); the probes show the code.

### Arguments change, typing, dropping

- **A value from other arguments while the new one loads**: TanStack and Pinia Colada have `placeholderData`, and both report `status: 'success'` for it, so a reader must check `isPlaceholderData`. RTK Query has `data` against `currentData`. Ours keeps it under `keepWhileLoading` and says no `updatedAt`.
- **Waiting for typing to stop**: no library read has it. Pinia Colada's delay plugin delays the loading flag, not the fetch.
- **Drop at once and read again**: TanStack's `resetQueries` is the analog, by key or by a predicate over `meta`. nanostores has `invalidateKeys` against `revalidateKeys`. Pinia Colada has no such call, and `remove` on an active entry strands its readers.

### Identity and keys

- **An equal value keeps its object**: TanStack (`replaceEqualDeep`, which works through bigints but returns a Map, Set, Date or class instance new), RTK Query, Apollo. Pinia Colada does not, by design. Ours: `share.test.ts`.
- **A key nobody names is ours alone.** Every library read takes a hand-written key. wagmi builds its keys from the action and its parameters, which is the nearest.
- **Bigints in a key throw** in TanStack's default hash and in Pinia Colada. wagmi's hooks pass their own hash function; `@wagmi/core`'s options do not carry it. A function in a TanStack key hashes to `null`, so a key made of "the reader and its arguments" cannot be had from the default hash.

## The chain

### The chain in the key

- **ours**: every call, shared request and value is keyed by the chain the app reads; a read that lands after a change is dropped; nothing is carried across (`web3ValueChain.svelte.test.ts`, nine tests).
- **`@wagmi/core` alone puts no chain in a key unless the caller passes one.** After `switchChain` the query still shows the other chain's answer, and a refetch overwrites it under the same key. A read in flight across the switch lands and is shown while the config says the other chain. Only the React hooks add `useChainId()` to the key.
- **Nothing in wagmi's store touches a query** on a chain switch, an account switch or a disconnect.
- **redux-multicall** keyed results by chain id, and late answers landed under their own chain. **Drift** asks the chain id once and keeps it.

### Which block a read is made at

|                            | Block of a read that names none                     | Many reads at one block                                                      | The result says where                                                     | An older answer                                                                                                                            |
| -------------------------- | --------------------------------------------------- | ---------------------------------------------------------------------------- | ------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------ |
| **ours**                   | the head last seen, by number, once per beat        | yes, every call of a beat                                                    | `chainId`, `blockNumber` (for calls made before the read's first `await`) | the pin never goes back; a mined block raises it (`chain.test.ts`, the pinned-block tests)                                                 |
| viem, wagmi                | `latest`                                            | no: one multicall split into chunks landed on blocks 500, 500, 501, 501, 502 | no                                                                        | not noticed: a node at 198 after 200 is handed out as it came                                                                              |
| ethers 6                   | `latest`                                            | no                                                                           | no                                                                        | `FallbackProvider` keeps a height for `getBlockNumber()` and does not use it for reads: a call was answered by a backend ten blocks behind |
| redux-multicall (archived) | a number the app passes                             | yes                                                                          | in the store; hooks give `syncing`                                        | refused by the reducer; no floor of its own                                                                                                |
| Uniswap's interface, 2023  | the head, never back                                | yes                                                                          | as above                                                                  | `fastForward(receipt.blockNumber)` raised it                                                                                               |
| Uniswap's interface, today | `latest`                                            | no                                                                           | no                                                                        | no: `fastForward` has no caller left                                                                                                       |
| **ether-state**            | its own head, **by hash**, `requireCanonical: true` | yes                                                                          | watched calls: `{ value, block }`                                         | head never back; each batch carries a `getBlockNumber()` sub-call checked against the pin                                                  |
| Solana kit                 | the node's newest at a commitment                   | no                                                                           | `context.slot` on every response                                          | tracked values drop an older slot; `minContextSlot` is a floor **the node enforces**                                                       |
| The Graph                  | the indexer's latest                                | by number or hash                                                            | `_meta.block`, when asked                                                 | `number_gte` is a floor **the indexer enforces**; a plugin raises it to the highest block seen                                             |
| PAPI                       | `finalized` by default, or `best`, or a hash        | yes, by hash                                                                 | `watchValue` only                                                         | a pinned block stays readable until unpinned                                                                                               |

- **A node that lacks the block.** viem throws "header not found" at once (it is code -32000, which its retry refuses); a `fallback` passes it to the next transport. redux-multicall retried forever at 1–2.5 s, for any -32000. ether-state retries, and a watch moves on to the head current at the retry. Ours asks six times, 250 ms apart, at the same block.
- **viem's `fallback` ranking measures latency and `net_listening`, not heads**: a faster node ten blocks behind wins.
- **The race has a name outside our notes**: `eth-defi` (Python) documents it with dated incidents, and fixes it by reading behind the tip. For wagmi and viem no maintainer statement about a stale read after a mined transaction was found; viem's source knows lagging nodes only inside the receipt wait.

### One answer per call per block

- **ours**: identical calls within a block share one request and one answer, single calls and batches alike (`calls.test.ts`, `chain.test.ts`).
- **viem does not dedupe `eth_call`.** It has in-flight dedupe for about twenty other methods, and a per-call opt-in (`requestOptions: { dedupe: true }`), in flight only. Its multicall batch aggregates without merging: two identical calls are both inside the one `aggregate3`.
- **TanStack shares one fetch per key and nothing beneath**: two keys that issue the same call make it twice.
- **ethers** shares identical requests for 250 ms, except `call()`.
- **Drift** caches a read that names no block with no expiry.

### The beat

- **ours**: a head pushed over the socket is the beat, at that block; the timer is the fallback (`blockClock.test.ts`).
- **wagmi 3 still documents the hand-written recipe**: `useBlockNumber({ watch })` and `invalidateQueries` in an effect. The head that set the invalidation off is not passed to the refetch, which goes at `latest`.
- **viem's block watcher is monotonic when it polls and not when it subscribes**: a lower head pushed over a socket is emitted.

## A pushed value

- **ours**: a failure, or silence past a limit, closes the subscription, hides the value and opens it again with a growing delay while the tab is visible (`web3Subscription.svelte.test.ts`).
- **viem's socket**: a keep-alive request every 30 s whose reply nobody reads; five reconnects 2 s apart, then it stops for good with no last signal. Subscriptions are sent again after a reconnect that works, and the gap is not fetched. **An open but silent socket is never detected** (ten minutes, twenty pings, no `onError`). A dead watcher also silences any later watcher with the same options until it is unwatched.
- **SvelteKit's `query.live`** reconnects with a growing delay; it is the nearest thing in the read libraries.

## Writing

### One transaction, seen through

- **viem's wait** resolves a replacement with the replacement's receipt. **A wallet "cancel" resolves with `status: success`**; only `onReplaced` says `cancelled`. It can reject a healthy pending transaction (`BlockNotFoundError` when the announced head cannot be fetched for 12.6 s), and on a fast chain it skips blocks that arrive during a scan. wagmi's action has no timeout by default.
- **It matches a replacement only if the node returned the original by hash at least once**, unless the app passes `replacement: { from, nonce }`. See the first gap below.
- **Nothing in viem or wagmi stops a second send.** wagmi 3's `writeContract` does not simulate, and checks the chain only when the call names one.
- **Pulsar** follows a speed-up to the new hash and tells a cancellation from a revert. It tracks and does not send: its retry runs the app's action again. It can say what became of a transaction whose hash every node forgot, from the sender and nonce.
- **thirdweb's `waitForReceipt`** has no replacement handling and rejects after 100 blocks. **useDApp** has had no release since 2024-05; a cancellation and a revert are one state there. **Across** reports a reverted approval as `txSuccess` and throws a `TypeError` on a reverted or cancelled deposit.
- **ours**: `web3Transaction.test.ts` and `mining.test.ts`: never sends twice, a repricing followed, a cancellation told from a revert, a failed wait kept as `unmined`.

### Reads that follow the write

- **ours**: before sending, the reads must have reached the last mined block; once mined, that block is the floor of the pin, the tags are invalidated, and `refreshed` settles when those reads have landed (`web3Transaction.test.ts`, "the reads that follow a transaction").
- **None of the seven write libraries does any of it.** The probe of viem shows the plain consequence: a read right after the receipt returned the old balance at `latest`, and an invalidation by hand refetched the same old figure and stored it as fresh.
- **thirdweb** invalidates `["readContract", chainId, address]` of the contract sent to, and the wallet's balances. It does so also when no receipt came and after a revert, and any hook that sets its own `onSettled` replaces it. Its Bridge widget sleeps 2 s.
- **Pinia Colada**: awaiting `invalidateQueries` in a mutation's `onSettled` holds the mutation until the refetches land, for active entries, if the hook returns the promise. It settles early, with old data, when another invalidation supersedes the awaited fetch.
- **Convex is the one system that enforces it.** A mutation's promise is held until every query has moved past the mutation's timestamp ("so clients can read their own writes"), and all queries move in one step at one timestamp. It can, because one server computes every query.

### A request, not a hash

- **A Safe's `eth_sendTransaction` returns the `safeTxHash`.** wagmi's `waitForTransactionReceipt` waits on the public client, so it never resolves.
- **Pulsar and LI.FI both take the Safe Transaction Service's `isSuccessful`**; neither reads logs. **useDApp** listens for `ExecutionSuccess` only, so a failed execution never ends its state.
- **The Safe Apps provider gives two answers for one failed proposal**: `eth_getTransactionReceipt(safeTxHash)` says `status 0x1`, `wallet_getCallsStatus` says 500.
- **ours** judges from the executing transaction's logs (`web3Transaction.test.ts`), which depends on no service.
- **EIP-5792** is not in our layer. viem's fallback for a wallet without it sends each call 32 ms apart and **keeps sending after a rejected call**.

### A flow

|          | Steps defined by              | A failed step retried                                       | Terms moved                                                                             | Signer checked                                                  | Held on pending transactions | Persisted                                   |
| -------- | ----------------------------- | ----------------------------------------------------------- | --------------------------------------------------------------------------------------- | --------------------------------------------------------------- | ---------------------------- | ------------------------------------------- |
| **ours** | the app (a recipe)            | from the failed step, never resending                       | the flow is spent: start again                                                          | account and chain, before each step; a change stops or fails it | yes                          | nothing                                     |
| LI.FI    | its API's routes              | an action of unknown outcome is waited on, not signed again | accepted within the slippage; beyond it a hook is asked, and anything but `true` throws | chain and account before each wallet call                       | no                           | nothing; resumed from a route the app saved |
| Relay    | its API's steps               | `execute(quote)` again resends everything                   | server side, not verified                                                               | not the account                                                 | no                           | nothing                                     |
| Across   | fixed: approve, deposit, fill |                                                             |                                                                                         |                                                                 | no                           | nothing                                     |
| Pulsar   | the app's one action          | runs the action again                                       |                                                                                         |                                                                 | no                           | `localStorage`                              |

Nobody holds a sequence while the account has transactions pending. Arbitrum's documentation says `pending` equals `latest` there, so a count of pending against latest is blind on it (DOCS).

## Position stamps outside web3

`consistency-stamps/FINDINGS.md` holds the survey: what each system calls the position, how a read says "exactly here" and "at least this new", and what the client is told when history is rewritten. What bears on our layer:

- **"As of" and "at least this new" are two different operations everywhere both exist.** Datomic in one sentence (DOCS): "sync ensures (by maybe waiting) that you have up to some time point t. as-of ensures (by maybe filtering) that you have not more than some time point t." The same pair: XTDB `SNAPSHOT_TOKEN` and `AWAIT_TOKEN`, MongoDB `atClusterTime` and `afterClusterTime`, Spanner `readTimestamp` and `minReadTimestamp`.
- **"As of" is taken for the upper bound** (Datomic, XTDB, SQL:2011). Our counter was named `asOf` and orders a read against a write, which is neither; it was renamed for that (the fifth gap below).
- **The lower bound has no shared word**: `sync`, `await`, `after`, `min`, "barrier", "observed", and on chains `minContextSlot`, `number_gte`, `fastForward`.
- **A counter of the client's own writes, with no server position, is Relay's `epoch`**: an operation is stale when it was last written at or before the invalidation epoch. It is the one analog of our invalidation counter.
- **Who waits when a replica is behind.** The server, in MongoDB, Postgres 19, XTDB, Datomic, Spanner. The client library, in Cosmos DB's SDK and in **etcd's `ordering` wrapper**, which keeps the highest revision seen, reissues an older answer on another endpoint and gives up after five rounds. Our retry on "header not found" is of the second kind, and etcd with serializable reads is the system in the situation most like ours: a total counter, uneven members behind one client, exact reads by revision.
- **A position that can be rewritten is a pair**: Kafka (offset, leader epoch), Postgres (LSN, timeline), etcd (revision, term). Postgres documents what is lost with the counter alone: "it has no notion of which timeline". Ours keeps the block number alone.
- **A second structure with its own position on the same axis** (our subgraph beside the node) has analogs: Datomic's `sync-index`, XTDB's `latest-submitted-tx` against `latest-completed-tx`. Each has its own wait.

## Testing

No library read tests its cache against a model, a state machine or with property-based tests: TanStack (about 653 example tests in query-core), Pinia Colada, RTK Query (one seeded random-walk invariant test, with no model behind it), Apollo, SWR. Ours: `valueTable.svelte.test.ts`, about 34,000 cells.

## What this says about our layer

Five gaps the round found in the layer as it is. Each is stated with the options; the recommendation is mine, and the choice and any name are yours.

### 1. A transaction replaced before our node saw it leaves the wait hanging

**Decided 2026-12-02: option B below was withdrawn by me and replaced, and you chose the replacement: the layer asks for the transaction just sent where it was sent. Done on the same day.** What follows the decision, then the options as first written.

- **Reproduced first**, with the real viem and wagmi over a scripted node: a cancellation mined, twenty blocks later the transaction still said `confirming`.
- **Why not the pending nonce (option A as written).** viem reports whatever other transaction it finds mined in the nonce slot as the replacement. A nonce read on the read node before the send is a guess in exactly this situation, and a nonce wrong by one names another transaction of the account's; the layer would clear the hash and the next run would send a second time.
- **What was built.** `Web3Transaction` takes `lookUpSent(hash)`, which the app answers through the wallet's own provider. The record of a sent transaction is made in one place, only of what that node said of this very hash, and handed to viem's wait.
- **Found on the way, with the real libraries in the loop:** wagmi's `waitForTransactionReceipt` throws for a mined revert, where the layer expected the receipt, so a mined revert was reported as "unknown reason" and as one that may still be mined, and its reads did not follow; the layer now calls viem's wait. Two runs that waited for one transaction each had its reads follow, and a run begun late started a wait of its own after the replacement was mined, where it looked in vain; there is now one wait for a sent transaction, whoever runs. `onMined` was told twice of a repriced transaction's receipt on a later run.
- **Still waiting for good:** a transaction replaced with no record handed (the wallet's node did not say), one replaced before the wait began on a node without `eth_getTransactionBySenderAndNonce`, and one dropped from every mempool and never replaced. `tests/unit/web3state/sentTable.md` lists every case with its outcome.
- **Not checked:** how MetaMask or a WalletConnect wallet answers the lookup.

viem's wait matches a replacement only once the node has returned the original transaction by hash (I read `waitForTransactionReceipt.ts:386-446`; the analog probe is `viem-write-ws/probes/01`, cases C1 and H). `mining.ts` passes the hash alone, and wagmi's action has no timeout. So when the wallet sends through another node (its own RPC, a private mempool) and the transaction is sped up or cancelled before our read node ever returns the original, our `Web3Transaction` stays `confirming` for good. A transaction that is merely slow to appear is not affected: its receipt is found once it is mined. Not reproduced against our layer yet.

- **A. Pass `replacement: { from, nonce }`.** The layer reads the account's pending nonce before the send and hands sender and nonce to the wait, which then looks in the nonce slot (`eth_getTransactionBySenderAndNonce`, where the node has it; reth and Besu do, geth does not) and otherwise scans blocks from the start. Cost: one `eth_getTransactionCount` per send, and the nonce read before the send can be wrong when another transaction is sent between. Closes the hole on nodes with the method, narrows it elsewhere.
- **B. A deadline on the wait, then the reconcile the layer already has.** After a limit the wait fails as `unmined`, and a run again goes through `reconcileSent`. Cost: small. It does not find the replacement; it stops the hang and hands the user a retry that will not send twice only if the reconcile can find the transaction, which in this case it cannot.
- **C. Ask the wallet's own node for the hash** (Pulsar does). Cost: a second provider in the layer's settings.
- **Recommendation: reproduce it first** with a probe against our own layer (a scripted node that never returns the original), then A, since it is the only one that finds the replacement.

### 2. A read from the subgraph has no floor after a transaction

**Decided 2026-12-02 with the plan (option A below), and done on the same day.** What follows the decision, then the options as first written.

- **In the layer:** `sharedRequest` hands whatever it sends the block the app's last transaction on that chain was mined in, and takes a function that says whether a failure means the source has not reached it. Such a failure is asked again once a second for up to a block's time, and the reader is kept waiting, not shown a failure. The mined block is kept per chain, with the chain's other position facts; before, one variable held it for all chains.
- **In the app:** a subgraph query cannot be written without its floor. One function writes every query, with `_meta(block: { number_gte: $floor })` in it, and `graphQuery` takes nothing else; a query written by hand fails `bun run check`.
- **Asked live:** a floor on `_meta` alone refuses the whole query; all seven of the app's queries were accepted with a floor of 0 and of two blocks back, and refused with "missing block" for one ahead. With a floor at the block the RPC had just reported, the gateway answered within 0.3 s eight blocks in a row and never refused: the floor mostly works by steering the query to an indexer that is up to date, where without it two of six indexers stood a block behind.
- **Not done:** a value read from the subgraph still says no `blockNumber` (the answer now carries the block; handing it to the value is one more piece of the layer's surface). The app's own check for loans the subgraph lacks stays.

The guarantee "nothing after a transaction is read at a block before it" holds for calls to the chain. A value read from the subgraph is read again as soon as the transaction is mined, the indexer may not have that block yet, and the old answer lands as current; with `every: Infinity` it stays until the next transaction. The app patches one case by hand (the check for loans the subgraph lacks). The Graph has the mechanism: `block: { number_gte: N }`, which the indexer enforces with "has only indexed up to block number N", and `_meta { block { number } }`, which would also give such a value its `blockNumber`.

- **A. The layer offers the floor to a reader.** A reader is handed the block the layer's reads must have reached (the mined block), and a subgraph reader puts it in its query as `number_gte`; a refusal is retried like "header not found". Cost: the readers that query the subgraph change; the retry schedule for an indexer is seconds, not 250 ms.
- **B. The reader reports its position, the layer compares.** A reader returns the `_meta` block beside its value; the layer refuses a value below the floor and reads again. Cost: every subgraph query grows a `_meta` selection; the layer learns of a second kind of position.
- **C. Leave it to the app**, as now.
- **Recommendation: A**, because the server-enforced floor is the one design the round found that works without the client comparing anything, and it gives the value its block for free.

### 3. The pin is a number, not a hash

**Decided 2026-12-02: a block is its number and its hash, and both are kept. Done on the same day.** The pin is a `Block` (`position.ts`), every call names the hash with `requireCanonical: true`, and a value says `blockHash` beside `blockNumber`. Another block at a number already learnt (a head asked for or pushed, a transaction's block) is the pin from then on; a node that goes on refusing the pinned block as not part of the chain has the head asked for anew. What it took that the options above did not foresee:

- **viem puts a single call that names a hash in no batch of its own**, so the layer sends a single call as a batch of one where the client batches through Multicall3, which viem does merge. Measured against the configured RPC: three single calls, a batch of two and a balance went out as one `eth_call`.
- **wagmi's `getBalance` drops a hash, and its `readContracts` drops it on a chain with no Multicall3.** The layer reads a balance through Multicall3 or by viem's own read, and sends such a batch call by call.
- **"Not currently canonical" is also what a node says of a head it holds and has not made its head yet.** The same endpoint said so of a block it had just reported once in the first 70 beats measured. It is asked again like a node that lacks the block, and believed only when it goes on saying so. After that change 200 beats were read with none failed.

Not done: what a reorganisation undoes (a value read at a block that left keeps what it holds until it is read again; a transaction mined there is not told un-mined).

### 4. Nothing checks that the node honoured the block

**Decided 2026-12-02 with the plan (option A, with a switch for chains like Arbitrum), and done on the same day.** What follows the decision, then the options as first written.

- **What was built.** How a read goes out is decided in one function, where three places decided it. The route through Multicall3 is made in one place, and carries a call of `getBlockNumber()`, once for all the reads of a tick at the pinned block; viem puts it in their request. Another number, or no answer, and nothing that request said is handed on: the reads are asked again six times and then fail, saying which block the node answered at.
- **Measured on the configured RPC:** three single calls, a batch of two and a balance still went out as one `eth_call`, the confirmation in it, three beats in a row.
- **Arbitrum, asked live:** with the confirmation on, every read failed ("The node answered at block 26539837, where it was asked at block 529349…": Multicall3 there says Ethereum's block number). With `confirmsBlock` false for that chain, the same reads went through, in one request.
- **Measured in the built app** (dashboard, Earn, Borrow): each tick made one merged request, which carried the confirmation, and three requests of their own with none, the price feeds' `fetchPrice`, which are simulations.
- **What it does not cover:** a read that goes out alone (a client that batches nothing, a call that names an account, a simulation), and the other requests of a tick large enough for viem to split (over 1,024 bytes of calldata; the confirmation is in one of them). `tests/unit/web3state/chainRouteTable.md` lists every case.
- **The browser tests' rig was such a proxy:** it answered every `eth_call` at one fixed block, whichever the app named, while the heads moved on. It now holds the head still with the state.

A node or proxy that ignores the block parameter answers at its own head, and the layer files the answer under the pinned block. ether-state adds one sub-call to each multicall batch, `getBlockNumber()` of Multicall3, and compares it with the pin, at no extra request.

- **A. Add the sub-call to batches** and treat a mismatch as a node that lacks the block. Cost: a few bytes per batch; single calls stay unchecked.
- **B. Leave it.**
- **Recommendation: A, later**: cheap, and it turns a silent wrong answer into a retry.

### 5. The counter's name says the opposite

**Decided 2026-12-02: the name goes, since our use of it is not what "as of" means. Done the same day.** `asOf` is the word for "not newer than this point" in Datomic, XTDB and SQL. Our field held a count of invalidations and drops, taken as the read of a value began, and decides whether that read began after the latest write. It is now `changesSeen` (the entry's field, internal to the layer; the name is a placeholder until you pick one). The one analog of such a counter calls it an epoch (Relay); the table of words in use is in `consistency-stamps/FINDINGS.md`.

## What others have that the layer could take

A list to weigh, in the order I would look at them. None is done.

1. **Say how a held value stands** (fresh, too old, changed by a write since): TanStack's `isStale`, redux-multicall's `syncing`. It is the thing most analogs show that our six fields hide, and it belongs to the parked naming decision.
2. **A lifetime for what nobody watches**, as a duration (`gcTime`), between our "forever" and "at once".
3. **An attempt count while a read is retried**, before an error is declared (TanStack `failureCount`, Pinia Colada's retry refs).
4. **Writing into a value** (`setQueryData`), which optimistic updates need. Convex, Replicache and Zero show what it costs to do properly: pending writes replayed on each new snapshot.
5. **A lookup by sender and nonce** for a transaction whose hash the node forgot (Pulsar's `readNonceSlot`, viem's `replacement`): the first gap above.
6. **Codes on diagnostics**, each with a page (Pinia Colada's `PINIA_COLADA_Rnnnn`).
7. **EIP-5792 status codes as verdicts** for a batch or a multisig (4xx never sent, 500 reverted, 600 partly).
8. **The served tip with a quorum** (eRPC): pin to the highest block two backends have, where a client has several endpoints.
9. **A hook for accepting moved terms** beside "start again" (LI.FI), and **resuming a flow** from something the app saved.

## Corrections to the earlier survey

What the survey said, and what the round found. Each is argued in the group's findings.

- "TanStack's `cancelRefetch: true` default is the nearest thing to our counter": it needs data already held and a call made by name; six paths go around it.
- "Pinia Colada is the only one whose model tells all six cases apart": RTK Query, Apollo and SWR do too. Pinia Colada is 2.0.0 (2026-11-30).
- "viem batches `eth_call` but does not dedupe it": true by default; there is a per-call opt-in, and "batches" means "aggregates, duplicates included".
- "redux-multicall pins fetches to a block and retries 'header not found'": the block is one the app passes, the retry has no limit and fires for any -32000.
- Uniswap's fast-forward: it existed and is dead code today; the interface reads through unpinned wagmi hooks.
- viem's dropped-transaction note: it describes an optional parameter; with the hash alone there is no scan at all.
- Solana's slot as a stamp: confirmed and stronger, the kit ships the refusal of an older slot. PAPI's `{ value, block }`: only on `watchValue`, and nothing compares positions.
- ethers' `FallbackProvider`: it does not refuse a backend that is behind.
- thirdweb's invalidation after a receipt: it also runs with no receipt and after a revert.
- Pulsar: it does not send, so its retry sends twice; a Safe is detected by the connector's name.
- LI.FI's `acceptExchangeRateUpdateHook`: asked only when the minimum output falls by more than the slippage.
- Replicache does not hold back a write's completion; Convex does. DynamoDB has no session token. Fauna's service ended (search titles only).

## Not verified

- SWR was read, not run, and it is the one library said to share our counter rule.
- SvelteKit's `query` was not run against a server, so whether two responses can cross there is unproven.
- The React and Svelte hooks of TanStack, wagmi, RTK Query, Apollo, thirdweb and useDApp were read, not mounted.
- PAPI, dedot, Sui, CosmJS, eRPC, graph-node and Uniswap's interface today: source or documentation only.
- Whether the app's RPC endpoints serve `eth_getTransactionBySenderAndNonce`, or honour a block hash with `requireCanonical`: the agents were told not to call them.
- Real wallets: every wallet in the probes is a script.
- Documentation quotes fetched through a summarising reader may differ from the pages by a word; the findings mark which.
- The first gap above has not been reproduced against our own layer.

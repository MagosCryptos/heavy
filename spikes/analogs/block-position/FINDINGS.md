# Block position: which block a read was made at, and what a library does about a node that is behind

Group `block-position` of the analogs spike, written 2026-12-02. The subject is one design question, answered for each analog: how the library decides and reports the block a read was made at, and what it does when the node that answers is behind. viem and wagmi are another group's.

Marks: **RAN** (a probe in this directory printed it), **SOURCE** (read in the source at the version or commit named), **DOCS** (documentation only), **UNVERIFIED**.

## What was read and run

The versions below were resolved from the npm registry and the repositories on 2026-12-02. Clones are under the scratch directory, not in the repository.

| Analog                                    | Version read                                                                                          | Last release                          | Repository state                                                                                |
| ----------------------------------------- | ----------------------------------------------------------------------------------------------------- | ------------------------------------- | ----------------------------------------------------------------------------------------------- |
| `@uniswap/redux-multicall`                | 1.1.8 (npm); source at commit `24c6963`                                                               | 2022-11-15                            | archived, last push 2022-11-19                                                                  |
| `Uniswap/interface`                       | commit `675b2c9` (2026-11-24); history at tag `v4.266.2` (2023-10-13)                                 | —                                     | active                                                                                          |
| `ethers`                                  | 6.17.0, commit `3ea4c22`                                                                              | 2026-06-18                            | active                                                                                          |
| `@gud/drift`                              | 1.0.2 (npm `latest`); source at `b95e11c`, which is `2.0.0-next.7`                                    | 1.0.2: 2025-09-15; next.7: 2025-09-17 | not archived, last push 2025-10-10                                                              |
| `ether-state`                             | 0.3.1 (npm); source at `a6fa674`, five days after 0.3.1                                               | 2026-09-20                            | active                                                                                          |
| `@solana/kit`, `@solana/react`            | 8.6.0, commit `c37a4ab`                                                                               | 2026-12-01                            | active                                                                                          |
| `@solana/web3.js`                         | 3.2.1, commit `35b1af7` (the v1 `Connection` API rebuilt on kit; 1.98.4 was the last 1.x, 2025-07-31) | 2026-11-10                            | active                                                                                          |
| Agave (the Solana node)                   | `master` `b25c0d9`                                                                                    | —                                     | active                                                                                          |
| `polkadot-api` (PAPI)                     | 3.3.0, commit `81eb01d`                                                                               | 2026-10-22                            | active                                                                                          |
| `dedot`                                   | 1.4.1, commit `d007a1d`                                                                               | 2026-11-28                            | active                                                                                          |
| `@graphprotocol/client-block-tracking`    | 2.0.6; repo at `159c8fa`                                                                              | 2024-08-22                            | not archived; last change to the plugin's source 2024-07-26, later commits are dependency bumps |
| `graph-node`                              | 0.45.0, commit `b87b4c0`                                                                              | —                                     | active                                                                                          |
| `@mysten/sui`                             | 3.0.1 (npm tarball)                                                                                   | 2026-11-19                            | active                                                                                          |
| `@cosmjs/stargate`                        | 0.39.0 (npm tarball)                                                                                  | 2026-05-04                            | active                                                                                          |
| `starknet`                                | 10.8.0 (npm tarball)                                                                                  | 2026-12-01                            | active                                                                                          |
| eRPC (an RPC proxy)                       | commit `a472e5c`, `0.5.0`                                                                             | —                                     | active                                                                                          |
| `web3-ethereum-defi` (`eth-defi`, Python) | 1.1, commit `fd0f2b0`                                                                                 | —                                     | active                                                                                          |
| EIP-1898; go-ethereum                     | `ethereum/EIPs` master; geth `2b9fa27`                                                                | —                                     | —                                                                                               |

Probes, all offline (`bun run probes`, 4.5 s in all):

- `probe-redux-multicall.mjs`: the reducer headless, then the `Updater` component under `react-test-renderer` with a fake multicall contract.
- `probe-ethers.mjs`: a `JsonRpcApiProvider` whose `_send` answers from a table; the polling subscriber; `FallbackProvider` over two such nodes.
- `probe-drift.mjs`: `createDrift` over a hand-written adapter.
- `probe-ether-state.mjs`: the package's watcher (`dist/esm/rpc/watch.js`) over a fake client, and its public `readFailurePolicy`.
- `probe-solana-kit.mjs`: `createAsyncGeneratorWithInitialValueAndSlotTracking` over fake request objects; the error decoder.
- `probe-graph-block-tracking.mjs`: the plugin's transform over a schema of a subgraph's shape.

Not probed, source only: PAPI and dedot (a probe needs a JSON-RPC server that speaks `chainHead_v1` and serves real metadata), the current Uniswap interface, Sui, CosmJS, Starknet.js, eRPC, graph-node.

---

## 1. `@uniswap/redux-multicall` 1.1.8 (archived)

**Q1. Which block.** Every chunk of calls is an `eth_call` of the multicall contract with an explicit block number. The library does not learn the head: the app passes `latestBlockNumber` to the `Updater` component as a prop, and the updater names that number in every fetch until the prop changes. So the app chooses the block, once per head it sees, and all calls of a tick share it.

- SOURCE, `src/updater.tsx:33-41` (same code in the published `dist/redux-multicall.cjs.development.js:1797`): `const { returnData } = await multicall.callStatic.multicall(chunk.map(…), { blockTag: blockNumber })`.
- RAN, `probe-redux-multicall.mjs`: `B   contract.multicall(1 call, {"blockTag":100})`, and `B block tags sent, in order: [100,100,100,101,102,103,104,103,7]`.
- It calls `UniswapInterfaceMulticall.multicall`, not Multicall2's `tryBlockAndAggregate`. That contract returns `blockNumber` beside `returnData`; the library destructures `returnData` only (line 33) and stamps the answer with the number it asked for (`updater.tsx:185`, `blockNumber: latestBlockNumber`). The probe's fake contract returns `blockNumber: 1` and the store still says `"blockNumber":100`.

**Q2. Does a result say its block.** In the store, yes: `callResults[chainId][callKey] = { data, blockNumber, fetchingBlockNumber }` (SOURCE `src/types.ts:41-48`). The lowest hook, `useCallsDataSubscription`, returns `CallResult { valid, data, blockNumber }`. The public hooks (`useSingleCallResult` and the rest) return `CallState { valid, result, loading, syncing, error }`: the number is gone and a boolean stands in for it, `syncing = blockNumber < syncingBlockNumber` (SOURCE `src/utils/callState.ts:49`), "true if the result is not for the latest block" (`src/types.ts:17`).

**Q3. A lagging node.**

- An answer older than the one held is refused by the reducer. SOURCE `src/slice.ts:98`: `if ((current?.blockNumber ?? 0) > blockNumber) return`. RAN: `A answer from block 99 arrives after it: {"1":{"KEY":{"data":"0xN","blockNumber":100}}}`. An answer for the same block replaces (`A a different answer for block 100 again: … "data":"0xSAME-BLOCK"`).
- There is no floor in the library. The block only rises because the app's block provider only raises it (section 2).
- The node does not have the block: the fetch is retried with no limit, at a random 1000–2500 ms. SOURCE `src/updater.tsx:13-17`: `const FETCH_RETRY_CONFIG = { n: Infinity, minWait: 1000, maxWait: 2500 }`; `src/updater.tsx:63-64`: `if (error.code === -32000 || error.message?.indexOf('header not found') !== -1) { throw new RetryableError(…) }`. RAN: three `contract.multicall(…{"blockTag":100})` lines, then `B after the retries: … "data":"0xat100","blockNumber":100`.
- What that condition also catches: every error with code -32000 whatever its message, and every error that has no `message` at all (`undefined !== -1` is true). Both are retried forever.
- The retries of block N stop when a fetch for another block starts (`src/updater.tsx:272-274`). RAN: one more request for the abandoned block still goes out after the cancel, because `cancel()` rejects the promise but the loop is asleep and calls `fn()` once more on waking (`src/utils/retry.ts:50-71`): `B block tags sent … 103,104,103`.
- A fetch that fails for any other reason wipes the value held. SOURCE `src/slice.ts:85-89`: `delete current.fetchingBlockNumber; current.data = null; current.blockNumber = fetchingBlockNumber`. RAN: `A fetch for block 101 failed: {"1":{"KEY":{"data":null,"blockNumber":101}}…`. The older value is not kept beside the error.

**Q4. Reorganisations.** By number only. Nothing names a block hash (looked: `grep -rniE "blockHash|\bhash\b" src/` outside the generated ABI types, nothing). A value read at block N on a branch that was dropped stays until the next fetch replaces it.

**Q5. The chain.** The chain id is the first key of both maps, listeners and results (SOURCE `src/types.ts:29-48`; RAN `A same call on chain 5: {"1":{…},"5":{…}}`). The call key itself is `address-callData[-gasRequired]` (`src/utils/callKeys.ts:4`). On a switch nothing is cleared: chain 1's results stay in the store (`B after the switch: {"1":{…"0xat104"…},"5":{…"0xat7"…}}`). An answer that lands late is written under the chain id its fetch was started with (`src/updater.tsx:161,183`), so it cannot land on the other chain. "For now, one updater is required for each chainId to be watched" (`src/updater.tsx:229`).

**Q6. After a transaction.** Nothing in the library. Uniswap's app did it from outside (section 2).

**Q7. The beat.** A change of the `latestBlockNumber` prop. Each listener says how many blocks may pass between fetches: `blocksPerFetch`, default 1, `NEVER_RELOAD = { blocksPerFetch: Infinity }`; a key is fetched when what is held is older than `latestBlockNumber - (blocksPerFetch - 1)` and no fetch for a recent enough block is in flight (SOURCE `src/updater.tsx:138-144`). With several listeners on one key the smallest `blocksPerFetch` wins (`src/updater.tsx:106-108`; RAN `A listeners: {"1":{"KEY":{"1":1,"5":1}}}`: counts per period). No handling of a hidden tab in the library (looked: `grep -rE "visibilit|document\.hidden|visibilityState" src/`, nothing).

**Q8. Cost.** No request to learn the block (the app's). One `eth_call` per chunk of outdated keys per block.

---

## 2. `Uniswap/interface`

### As it was with redux-multicall (tag `v4.266.2`, 2023-10-13)

- **The block provider.** `BlockNumberProvider` (`src/lib/hooks/useBlockNumber.tsx`) holds `{ chainId, block, mainnetBlock }` in React state, fed by `provider.on('block')` of the wallet's ethers v5 provider and one `getBlockNumber()` at start. It never goes backwards. SOURCE lines 50-53: `if (chainBlock.chainId === chainId) { if (!chainBlock.block || chainBlock.block < block) { return { chainId, block, … } } }`.
- **Fast forward (Q6).** The transaction updater raises the block to the receipt's as soon as it has the receipt. SOURCE `src/lib/hooks/transactions/updater.tsx:97-99`: `.then((receipt) => { fastForwardBlockNumber(receipt.blockNumber); onReceipt({ chainId, hash, receipt }) })`. `fastForward` is the same `onChainBlock` as above, so it only raises. Since `multicall.Updater` is given that block (`src/lib/state/multicall.tsx:61-66`) and names it in every fetch, every listened call is fetched again at the transaction's block or later, and a node that does not have it yet answers "header not found" and is asked again. That is a floor: the mined block, held until a head above it is seen.
- **Chain switch (Q5).** The provider's state is reset and the block is `undefined` until the new chain's first head: `const activeBlock = chainId === activeChainId ? block : undefined` (line 46), and the updater does nothing without a block (`src/updater.tsx:264`).
- **Hidden tab (Q7).** The `'block'` listener is attached only while `useIsWindowVisible()` is true (lines 63-94), so a hidden tab has no beat and nothing is fetched.
- **Per chain period.** `blocksPerFetch` 15 for Arbitrum and Optimism, 5 for Avalanche, BNB and Celo, 1 otherwise (`src/lib/state/multicall.tsx:17-31`).

### As it is today (commit `675b2c9`, 2026-11-24)

- **redux-multicall is gone.** No `package.json` in the checkout names it (looked: `apps/web/package.json`, root, `packages/uniswap/package.json`). Reads are wagmi 3.6.17 hooks over TanStack Query 5.90.20.
- **Reads are not pinned.** SOURCE `apps/web/src/hooks/permit2/useTokenAllowance.ts:23-34`: `useReadContract({ address, chainId, abi, functionName: 'allowance', args, query: { enabled } })`, no `blockNumber`. Looked: `grep -rnE "blockNumber:|blockTag:" apps/web/src` finds block-timestamp lookups of an auction's own blocks and receipts, and no read given the provider's block.
- **The provider is a leftover.** `apps/web/src/lib/hooks/useBlockNumber.tsx:1`: `// TODO(WEB-4448): for multichain, refactored our custom useBlockNumber in favor of wagmi's hook. Remove this provider`. `fastForward` is still in the context (lines 101-105) and has no caller: `grep -rn "useFastForwardBlockNumber" apps/web/src` finds its definition only. `useBlockNumber()` has two readers (the pending-transaction poller and a limit-order progress indicator).
- **After a transaction (Q6) today:** a refetch by kind of transaction, with no block in it. SOURCE `useTokenAllowance.ts:36-37`: `// Refetch when any approval transactions confirm` / `useTriggerOnTransactionType(TransactionType.Approve, refetchAllowance)`. A node behind the receipt answers that refetch with the old allowance and nothing notices.
- **Hidden tab:** the leftover provider still listens only while the window is visible (lines 71-89).

The fast-forward design was removed together with the multicall layer, not replaced.

---

## 3. ethers 6.17.0

**Q1. Which block.** `"latest"`, chosen by the node, per request. SOURCE `src.ts/providers/abstract-provider.ts:768-769`: `_getBlockTag(blockTag?: BlockTag) { if (blockTag == null) { return "latest"; }`. RAN `probe-ethers.mjs`: `A sent: eth_call [{…},"latest"]`, `A sent: eth_getBalance ["0x…aa","latest"]`. The app can pass `blockTag` on each call (a number, a tag, or a 32-byte hash, which is sent as a bare string: `A sent: eth_call [{…},"0xabab…"]`); the library pins nothing itself and has no provider-wide block.

**Q2.** No. `call()` resolves to a hex string, `getBalance()` to a bigint. Only objects that are about a block carry one (`Block`, `TransactionReceipt.blockNumber`, `Log.blockNumber`).

**Q3. A lagging node.**

- A plain provider has no notion of it. The polling `'block'` subscriber follows the node backwards and then repeats itself. SOURCE `src.ts/providers/subscriber-polling.ts:71-79`: `if (blockNumber !== this.#blockNumber) { for (let b = this.#blockNumber + 1; b <= blockNumber; b++) { … emit("block", b) } this.#blockNumber = blockNumber; }`. RAN: `C heads the node reported, poll by poll: [100,101,100,102,102,103]` gives `C 'block' events emitted: [101,101,102,103]`: block 101 is announced twice.
- `FallbackProvider.getBlockNumber()` never goes backwards. SOURCE `src.ts/providers/provider-fallback.ts:621-624`: `const mode = getFuzzyMode(this.quorum, results); … if (mode > this.#height) { this.#height = mode; } return this.#height;`. RAN: `D behind drops to 80; fallback.getBlockNumber(): 95`, `D behind jumps to 120 … 120`, `D behind back at 110 … 120`.
- That height is not used for reads. A `call` goes to whichever backend the priority and a shuffle pick, at `"latest"`, and no backend's height is compared with anything. RAN, quorum 1: `D fallback.getBlockNumber(): 95` then `D fallback.call(): answered from the state at head 90`, `D   eth_call sent to behind: 1 | to fresh: 0`. `waitForSync(config, blockNumber)` exists and counts `outOfSync`, and its one call site passes 0, at start (SOURCE `provider-fallback.ts:139-158` and `:562`: `await waitForSync(config, 0);`). The bootstrap height is the median of the backends' first heights (`:611-617`), which is how the probe got 95 from 90 and 100.
- With a quorum above 1 a backend that is behind is caught only when its answer differs: the read fails. RAN: `D quorum 2, backends at 90 and 100, call(): threw SERVER_ERROR - quorum not met`.
- "header not found" is not handled anywhere (looked: `grep -rn "header not found" src.ts/`, nothing).
- `waitForBlock(blockTag)` is declared and throws. SOURCE `abstract-provider.ts:1297-1300`: `async waitForBlock(blockTag?: BlockTag): Promise<Block> { assert(false, "not implemented yet", "NOT_IMPLEMENTED", …`.
- A private `#lastBlockNumber` is consulted for negative block tags and can never hold a value: it starts at -1, is set again to -1 on `pause()`, and its only other write is guarded by `if (this.#lastBlockNumber >= 0)` (SOURCE `abstract-provider.ts:496, 751, 793, 1596`).

**Q4.** By number or tag by default. A hash can be passed and is sent as a bare string; ethers has no way to say `requireCanonical` (looked: `grep -rn "requireCanonical" src.ts/`, nothing). Held values: ethers holds none.

**Q5.** A provider is one network. Every read is awaited together with `getNetwork()` (`abstract-provider.ts:1087-1093`), and a provider that finds another chain than it expects fails with `NETWORK_ERROR`, "network changed: X => Y" (`:954`). There is no cache to key except the 250 ms one below, which lives in the provider instance.

**Q6.** Nothing. `tx.wait()` returns a receipt with its `blockNumber`; no later read is tied to it.

**Q7.** `provider.on('block')` is a poll of `eth_blockNumber` every 4000 ms on an HTTP provider (`subscriber-polling.ts:48`, `abstract-provider.ts:427-430`), and an `eth_subscribe ["newHeads"]` on a socket provider (`provider-socket.ts:125-135`). The poller emits every number between the last and the new one. No hidden-tab handling (looked: `grep -rn "visibil\|document.hidden" src.ts/`); `provider.pause()` and `resume()` are for the app to call.

**Q8.** Polling: one `eth_blockNumber` per 4 s, three per mainnet block, none on a socket. Nothing else.

**Not asked: identical requests share one answer for 250 ms.** `cacheTimeout`, default 250 (SOURCE `abstract-provider.ts:585-613`, "Shares multiple identical requests made during the same 250ms"). It covers `getBlockNumber`, `getBalance`, `getCode`, `getStorage`, `getTransactionCount`, `getBlock`, receipts and gas prices. It does not cover `call()`, which goes to `_perform` directly (`:1030`). RAN: `B two identical call() in one tick -> eth_call requests: 2`; `B two identical getBalance() and two getBlockNumber() in one tick -> requests: 1 and 1`; and the window is time, not a block: `B 100 ms later the node is at 101; getBlockNumber(): 100`.

---

## 4. Drift (`@gud/drift` 1.0.2)

**Q1.** The node's `latest` unless the app passes `block`; nothing is pinned by the library.

**Q2.** No. A read resolves to the decoded value.

**Q3.** No notion of a node behind. What Drift has instead is a cache with no clock and no block: a read that names no block is kept under a key with no block in it and is served from there until the app deletes it or 500 entries push it out (`LruStore`, `max: 500`). RAN `probe-drift.mjs`: `A read, no block named -> 100n | requests so far: 1`, then `B five blocks later, same read -> 100n | requests so far: 1`. A read at the tag `'latest'` is kept under the word: `C one block later, "latest" again -> 105n | requests so far: 3`.

**Q4.** The `block` option is part of the key as given (a number, a tag or a hash), so a read at a hash is exact and a read at a number is not checked.

**Q5 and the key.** `[chainId, kind, { address, args, block, fn }]`. RAN: `A the key it is kept under: [1,"read",{"address":"0x…aa","fn":"totalSupply"}]` and `C … [1,"read",{"address":"0x…aa","block":"105n","fn":"totalSupply"}]`. SOURCE (repo `b95e11c`, `packages/drift/src/client/cache/ClientCache.ts:455-460` and `:546-549`): `return this.#createKey("read", { address, args, block, fn })`. The chain id is asked once and kept: `chainId ??= await adapter.getChainId()` (`src/client/Client.ts:174-180`), so an adapter whose wallet moves to another chain keeps reading and writing under the old id. RAN: `F the adapter now answers chain 5 at head 7; read -> 106n | key: [1,"read",…]`, `F getChainId requests in the whole run: 1`.

`cachedMulticall` (`src/client/utils/cachedMulticall.ts:38-50`) asks the cache for each call under the same read key, sends only the misses and stores each answer under its read key, so a multicall and a single read share entries. RAN: `D multicall of the same read, no block -> [{"success":true,"value":"100n"}] | requests so far: 3`.

**Q6.** By hand. The README's pattern is `onMined: () => contract.cache.invalidateRead(…)` or `clearReads()`. Nothing invalidates on its own (looked: `grep -rn "invalidate\|clearReads\|cache\.clear" packages/drift/src`, only the cache classes and their tests). RAN: `E after cache.invalidateRead(): read -> 106n`.

**Q7, Q8.** No beat, no extra request.

---

## 5. `ether-state` 0.3.1

Rewritten on Effect; the client is `EvmClient`. Where the repository head (`a6fa674`, five days after 0.3.1) differs from the published build, it is said.

**Q1. Which block.** The client keeps a head of its own (`BlockHead`: number, hash, parent hash, timestamp, when and from which endpoint it was observed) and a read that names no block is made at that head, by hash. SOURCE `src/rpc/client.ts:743-784` (published `dist/esm/rpc/client.js:495`): `const reference = read.block ?? "latest"` … `const block = hash === null ? number : { blockHash: hash, requireCanonical: true }`. The head is taken from memory when it was observed less than one block time ago, and asked for otherwise (`getBlock()`, `client.ts:1196-1212`). A watched call is read at each head the watcher is handed. RAN `probe-ether-state.mjs`: `A call() was asked at block: {"blockHash":"0xaaa","requireCanonical":true}`. The library chooses, per head; reads made within one head share it.

**Q2.** A watched call does: `WatchedCall<A> = { value, block: BlockHead }` (SOURCE `src/rpc/watch.ts:21-24`; RAN `A emitted: {"value":"0xaa","block":{"number":"100n","hash":"0xaaa"}}`). A one-off `client.call()` resolves to the bare hex string.

**Q3. A lagging node.**

- The head never goes back in number: it changes when a block is higher, or has the same number and another hash (SOURCE `client.ts:1054-1059`).
- A batch proves which block it ran at. The Multicall3 batch carries one more call, `getBlockNumber()` of Multicall3 itself, and the answer is refused when it is not the pinned number. SOURCE `src/rpc/multicall.ts:175-186`: `[address, false, getBlockNumberSelector]` … `BigInt(metadata[1]) !== blockNumber` … `message: "Multicall block verification failed"`. After one such failure the batcher stops batching for good (`this.blockVerificationSupported = false`) and falls back to single calls.
- The node does not have the block: classified by message and retried. RAN: `C "header not found" -> retry`, `C "unknown block" -> retry`, `C "block not found" -> retry`, `C "missing trie node …" -> rotate` (another endpoint), `C "execution reverted" -> stop`. SOURCE `src/rpc/recovery.ts:30-31`. A repeated attempt at one endpoint waits 50 ms after `BlockUnavailable`, 100 ms otherwise (`client.ts:1179`); "The attempt limit is at least four and expands to cover the verified eligible endpoints", inside one `requestTimeout` budget (DOCS, its README; the code is `client.ts:1154-1186`).
- A watched call does not keep asking for a head that has passed: after a retryable failure it waits 500 ms and subscribes to the heads again. SOURCE `watch.ts:46-47`: `// Re-subscribe to the current head after an outage. Do not retry an obsolete head forever.` RAN: `B calls made: ["0xaaa @0ms","0xbbb @500ms"] | subscriptions to heads: 2`.
- Heads that arrive while a read runs are dropped except the newest (`Stream.buffer({ capacity: 1, strategy: "sliding" })`, `watch.ts:41`). RAN: heads 101, 102 and 103 in one instant give one read, at 103.

**Q4. Reorganisations.** By hash, with `requireCanonical: true` (EIP-1898), so a node that has moved off that block must refuse (`hash is not currently canonical` in geth, section 11). The probe shows how the client classifies that answer: `C "hash is not currently canonical" -> rotate`, that is, try another endpoint; the watcher then ends as `Failed` with the previous value rather than resubscribing (`shouldResumeWatch` is true only for "retry" and for pruned state, `recovery.ts:44-45`; `watch.ts:57-59`). The head itself is replaced by a block of the same number and another hash (`client.ts:1056`). In the repository head, not in 0.3.1, there is also `liveChain` (`src/rpc/live-chain.ts`), which keeps the last 128 blocks, finds the common ancestor and emits `{ kind: "revert", from, ancestor }`; the README still says "Native watch reorg rollback … still need work and tests".

**`newHeads` gap recovery.** In 0.3.1: `completeHeads()` (`dist/esm/rpc/client.js:562-580`), "Expand head gaps, fetch with bounded concurrency, and retain chain order": for a head N after a head P it emits P+1…N, fetching the missing headers by number, eight at a time. A poll of `eth_getBlockByNumber("latest")` runs beside the socket and is skipped while the last socket head is fresh (`pollHeads`, `client.ts:1283-1295`).

**Q5.** One client is one chain, with the expected chain id checked against each endpoint when it is added (`client.ts:368`). The shared-request key carries the chain id (`client.ts:1128`: `rpcQueryKey({ chainId: this.config.network.chainId, method, params })`).

**Q6.** Nothing specific. `sendRawTransaction` only (no wallet); no floor from a receipt.

**Q7.** Both: `eth_subscribe newHeads` on every connected socket and a poll, each second (or each block time under 500 ms), skipped while a socket head is fresh. No hidden-tab handling (looked: `grep -rE "visibilit|document\.hidden|visibilityState" src/`, nothing).

**Q8.** One `eth_getBlockByNumber("latest")` a second while no socket is fresh; one `eth_getCode` of Multicall3 at the pinned block per batch (`multicall.ts:169`) and one extra sub-call inside the batch; hedged second attempts are counted in `client.metrics.requests.extraAttempts`.

---

## 6. Solana: `@solana/kit` 8.6.0, `@solana/react` 8.6.0, `@solana/web3.js` 3.2.1

**Q1. Which slot.** The node chooses: the newest bank it has at the commitment asked for. kit sends `confirmed` unless told otherwise (SOURCE `packages/rpc/src/rpc-default-config.ts:18`: `defaultCommitment: 'confirmed'`). The request for an account has no "at slot N": its options are `commitment`, `encoding`, `dataSlice` and `minContextSlot` (SOURCE `packages/rpc-api/src/getAccountInfo.ts:27-57`). So many reads cannot be pinned to one slot except by asking for them in one request (`getMultipleAccounts`).

**Q2. Does a result say its position.** Yes, in the response itself, for the methods that read state: `SolanaRpcResponse<T> = { context: { slot }, value }` (SOURCE `packages/rpc-types/src/rpc-api.ts:3-6`). Subscription notifications have the same envelope. web3.js keeps both forms of each method, `getBalance()` returning the bare value and `getBalanceAndContext()` returning `RpcResponseAndContext<T> = { context, value }` (`packages/web3.js/src/connection.ts:612-617, 3066, 3098`).

**Q3. A lagging node.**

- _The floor is an argument of the request._ `minContextSlot`: "Prevents accessing stale data by enforcing that the RPC node has processed transactions up to this slot" (SOURCE `packages/rpc-api/src/getAccountInfo.ts:43-46`). The node refuses rather than answer from an older slot. SOURCE Agave `rpc/src/rpc.rs:298-304`: `if let Some(min_context_slot) = min_context_slot && bank.slot() < min_context_slot { return Err(RpcCustomError::MinContextSlotNotReached { context_slot: bank.slot() }…`. The error is JSON-RPC code -32016, "Minimum context slot has not been reached", with `data.contextSlot`, the slot the node was at (`rpc-client-api/src/custom_error.rs:27, 236-241`). RAN `probe-solana-kit.mjs`: `C is MIN_CONTEXT_SLOT_NOT_REACHED: true`, `C error.context.contextSlot (the slot the node was at): 90`.
- _kit does not retry it._ Looked: `grep -rln "MIN_CONTEXT_SLOT" packages/*/src` finds the three error tables in `packages/errors` and nothing else. The app decides.
- _An answer older than the one held is refused, in the library, when a value is fed by a fetch and a subscription._ `createAsyncGeneratorWithInitialValueAndSlotTracking` and `createReactiveStoreWithInitialValueAndSlotTracking` in kit, and `useTrackedData`, `useTrackedDataQuery`, `useTrackedDataSWR` in `@solana/react`. SOURCE `packages/kit/src/create-async-generator-with-initial-value-and-slot-tracking.ts:157-160`: `.then(({ context: { slot }, value }) => { … if (slot < lastUpdateSlot) return; lastUpdateSlot = slot;`. RAN: arrivals `push@100, fetch@90, push@99, push@100 (other value), push@101` yield slot 100, slot 100 (the other value) and slot 101; the fetch from slot 90 and the push from slot 99 never come out.
- _The comparison is not the same in the three places._ The store and the SWR bridge let an equal slot replace (`slot < lastUpdateSlot` drops, `create-reactive-store-…:187-195`; `data.context.slot >= cachedSlot` passes, `packages/react/src/swr/useTrackedDataSWR.ts:90`); the TanStack bridge wants a strictly newer one (`value.context.slot > cachedSlot`, `packages/react/src/query/useTrackedDataQuery.ts:166`).
- _The mark dies with the store, and the React bridges say so._ SOURCE `useTrackedDataQuery.ts:160-162`: "Refuse any envelope older than the slot the cache already holds. A fresh store (e.g. after a remount) tracks slots from scratch, so without this it could overwrite the cached value with an older one from a lagging RPC node." So the floor is the slot of the value held in the cache, per key; nothing raises it but a newer value for that key.
- A plain `rpc.getBalance(…).send()` compares nothing.

**Q4. Reorganisations.** By slot number, and by commitment: `processed` (may be on a fork), `confirmed`, `finalized` (SOURCE `packages/rpc-types/src/commitment.ts:9`). No hash names the position of a read. A value read at `processed` on a fork that is dropped is not withdrawn by anything in kit; the slot comparison would keep it over a later, lower-slot answer from the surviving fork. UNVERIFIED how often that happens: it needs a cluster, which a probe here cannot fake honestly.

**Q5.** A client is one cluster; the cluster is in the type (`'~cluster'`), not in a cache key. kit has no cache; the React bridges key by what the app passes to TanStack Query or SWR.

**Q6. After the app's own transaction.** The mechanism exists in the protocol and is not wired in the client.

- With web3.js the app can do it by hand: `confirmTransaction()` resolves to `RpcResponseAndContext<SignatureResult>` (`connection.ts:3788-3800`), so its `context.slot` can be passed as `minContextSlot` to the next reads, and a node behind it refuses with -32016. Exact semantics: the node's bank at the commitment asked for must be at that slot or later; it is a floor, not a pin.
- kit's own confirmation throws the slot away: `getRecentSignatureConfirmationPromise(…) => Promise<void>` (SOURCE `packages/transaction-confirmation/src/confirmation-strategy-recent-signature.ts:17-21`); the send-and-confirm functions resolve to `void` or to the signature (`packages/kit/src/send-and-confirm-transaction.ts:19`, `send-transaction-internal.ts:120`). Looked for a use of the confirmation's slot: `grep -rn "minContextSlot\|context.slot" packages/transaction-confirmation/src packages/kit/src/send-*.ts`, nothing.
- Where `minContextSlot` is used today is the other direction, at send time: the slot the blockhash was read at is handed to the wallet so that its simulation does not run on an older node. SOURCE `packages/signers/src/types.ts:31-36`: "They can use this information to ensure that they don't run the simulation at too early a slot." The wallet-adapter examples do the same (`solana-web3.js` repo, `examples/wallet-adapter/components/SendTransaction.tsx:30-32`: `context: {slot: minContextSlot}` from `getLatestBlockhashAndContext()`).

**Q7.** Subscriptions over a WebSocket (`accountNotifications`, `slotNotifications`), with a pinger that keeps the socket alive (`packages/rpc-subscriptions/src/rpc-subscriptions-autopinger.ts`). No poll. No hidden-tab handling in kit or `@solana/react` (looked: `grep -rE "visibilit|document\.hidden|visibilityState"`, nothing); the React bridges set `refetchOnWindowFocus: false` so that a focus does not reopen the socket.

**Q8.** None. The slot is in the answer already.

---

## 7. Polkadot: `polkadot-api` (PAPI) 3.3.0, and `dedot` 1.4.1

Both sit on the new JSON-RPC interface, where the node pushes the tree of recent blocks (`chainHead_v1_follow`) and the client reads at a block of that tree by hash. All SOURCE or DOCS; nothing here was run.

**Q1. Which block.** The app says, per read: `at: "best" | "finalized" | <hash>`. PAPI's default is `finalized`; dedot's is `best`.

- PAPI SOURCE `packages/client/src/types.ts:429-433`: "`at` could be a block-hash, `best`, or `finalized` (default)".
- dedot SOURCE `packages/api/src/json-rpc/group/ChainHead/ChainHead.ts:933-942`: `return ensurePresence(this.#bestHash || this.#finalizedHash);`.
- The word is turned into a hash once, at the start of the read, and every operation of that read names the hash. Many reads can be pinned to one block by passing the same hash (PAPI `getValue(…, { at: hash })`; dedot `await client.at(hash)`, an API object bound to that block, `packages/api/src/client/V2Client.ts:353`).

**Q2.** PAPI: a watched value does, a one-off does not. `watchValue: (options?: { at: "best" | "finalized" }) => Observable<{ block: BlockInfo; value: Payload }>` and `getValue: (options?: PullOptions) => Promise<Payload>` (SOURCE `packages/client/src/storage.ts:88, 95-98`). `BlockInfo = { hash, number, parent, hasNewRuntime }` (`packages/observable-client/src/chainHead/chainHead.ts:72-85`). `watchEntries` also emits `block`. dedot: no; a subscription's callback gets the values only (`packages/api/src/storage/NewStorageQuery.ts:62-99`), and `client.on('bestBlock' | 'finalizedBlock', block => …)` is how the app learns the position.

**Q3. A lagging node.** The question has another shape here, because the reads and the heads come over one connection from one node: a read at a block the node announced cannot be answered from an older state.

- Order is by construction, not by comparison. PAPI's `watchValue` reads once per best (or finalized) block, one after another: `chainHead[isBest ? "best$" : "finalized$"].pipe(lossLessExhaustMap(() => getRawValue$(…)))` (`storage.ts:250-253`). `finalized$` only advances; `best$` can move to a block of a lower number on a reorg, and the value then follows it: with `at: "best"` the UI can go back, by design.
- The block is not available. PAPI: `BlockNotPinnedError` ("Block ${hash} is not pinned") when the hash is not in the client's tree (`chainHead/errors.ts`, `chainHead.ts:129-139`). For `best` and `finalized` the read is tried again at whatever is best or finalized now (`enhancers/optionalHash.ts:27-37`: `catchError((e) => e instanceof BlockNotPinnedError ? result$ : throwError(() => e))`); for a hash the app named, the error is the app's. A node that answers `operationInaccessible` is asked again after 750 ms, without limit (`enhancers/operation-inaccessible-retry.ts:4-11`).
- dedot: `ChainHeadBlockNotPinnedError` and `ChainHeadBlockPrunedError`; a read that named no block is retried on the new best block (`const shouldRetryOnPrunedBlock = !at;`, `ChainHead.ts:1134, 1187, 1263`), and one that named a hash falls back to the `archive_v1` methods when the node has them (`#tryWithArchive`, `ChainHead.ts:959-973`).
- When the node cannot keep the follow consistent it sends `stop` and the subscription is dead: "because too many blocks have been pinned … or because a consensus mechanism creates a gap in the chain" (DOCS `paritytech/json-rpc-interface-spec`, `src/api/chainHead_v1_follow.md:291`, commit `8c81dbe`). Both clients follow again (`withStopRecovery` in PAPI; `ChainHeadStopError`, `retryStrategy = QUEUED` in dedot).

**Q4. Reorganisations.** By hash, always. The node keeps every block it announced until the client unpins it, also after the block was pruned from the chain: "Blocks stay pinned even if they have been pruned from the chain of blocks, and must always be unpinned by the JSON-RPC client" (DOCS same file, line 305), and the `finalized` event lists `prunedBlockHashes`. So a read in progress on a dropped block still finishes, exactly, and the client knows the block was dropped. PAPI counts users of each block and unpins one when nobody holds it and it is pruned or below the finalized height. SOURCE `chainHead/streams/pinned-blocks.ts:120-124`: `.filter(({ refCount, recovering, number, pruned }) => !refCount && !recovering && (pruned || number < finHeight))`. A read holds its block while it runs (`holdBlock`, `withHodl`, `chainHead.ts:436-478`). Held values: neither library holds values; an app that keeps the `{ block, value }` of a `watchValue({ at: "best" })` gets the next emission from the new best block.

**Q5.** A client is one connection to one chain. There is no cross-chain cache. dedot caches a chain-head operation's answer under the block hash and the operation, for 30 s or 256 entries: ``const cacheKey = `${atHash}::call::${func}::${params}` `` (`ChainHead.ts:1191`, limits `:77-78`), which is "one answer per call per block" with the hash as the block.

**Q6.** The transaction's events carry the block it is in: PAPI `block: { hash: string; number: number; index: number }` (SOURCE `packages/client/src/tx/types.ts:43-46`). A read `at: thatHash` is then exact: the state after that block, or `BlockNotPinnedError` if it has been unpinned. This is a pin, not a floor, and nothing does it for the app.

**Q7.** The follow subscription only; no poll. No hidden-tab handling (looked in `packages/client/src`, `packages/observable-client/src`, `packages/api/src`).

**Q8.** No request to learn the head. One `chainHead_v1_unpin` per batch of released blocks; dedot's storage subscription makes one `chainHead_v1_storage` per best block per subscription (`NewStorageQuery.ts:78, 105`), PAPI's `watchValue` at most one per block per watched entry.

---

## 8. The Graph: `graph-node` 0.45.0 and `@graphprotocol/client-block-tracking` 2.0.6

**Q1.** The indexer chooses: the latest block it has indexed, per query. The app can pin with `block: { number: N }` or `block: { hash: H }` on each root field (SOURCE `graph/src/schema/meta.graphql`, `input Block_height { hash, number, number_gte }`).

**Q2.** Only when asked: `_meta { block { number hash timestamp parentHash } deployment hasIndexingErrors }` (same file, `type _Meta_`), answered at the same block as the other fields of the same query. The hash is filled for the latest block and null when the query named a number (`graphql/src/store/resolver.rs:122-129`: "we therefore always return an all zeroes hash when users specify a block number").

**Q3, Q6. The floor.** `block: { number_gte: N }`: "the query will be executed on the latest block only if the subgraph has progressed to or past the minimum block number" (SOURCE `graph/src/schema/api.rs:1189-1192`). An indexer behind it refuses. SOURCE `graphql/src/store/resolver.rs:132-142`: `if ptr.number < min { return Err(QueryExecutionError::ValueParseError("block.number_gte" …, "subgraph {} has only indexed up to block number {} and data for block number {} is therefore not yet available"`. It is a floor, not a pin: the answer is at the indexer's latest block, which the same query's `_meta` reports. After the app's own transaction the receipt's block number is that N. No retry on the server; the client asks again.

**The plugin.** `@graphprotocol/client-block-tracking` does the bookkeeping for a Graph Client gateway. To every query it adds `_meta { block { number } }`; it remembers the highest number an answer has reported, per subgraph; to every root field of every later query it adds `block: { number_gte: thatNumber }`. SOURCE `packages/block-tracking/src/transform.ts:121-127`: `if (existingMinBlock == null || newBlockNumber > existingMinBlock) { schemaMinBlockMap.set(delegationContext.subschema, newBlockNumber) }`. RAN `probe-graph-block-tracking.mjs`:

```
A first query sent: { troves(first: 5) { id debt } _meta { block { number } } }
A the answer says _meta.block.number = 100
B next query sent: { troves(first: 5, block: {number_gte: 100}) { id debt } _meta { block { number } } }
B the answer says _meta.block.number = 97
C query after an answer from block 97 sent: { trove(id: "1", block: {number_gte: 100}) { debt } _meta { block { number } } }
```

Three things about it:

- The floor is per subgraph and in memory (a `WeakMap` keyed by the subschema); nothing but an answer raises it, so a transaction's block is not fed in.
- It does not refuse an answer; it only asks the next question differently. The answer from block 97 above was handed to the app.
- It overwrites a block the query named itself. RAN: `E a query that names a block itself sent: { troves(first: 5, block: {number_gte: 104}) { id } … }` for a query written with `block: { number: 90 }`. In `shared.ts:94-96` the query's `block` argument is filtered out of `argNodes` and then looked for in `argNodes`, so it is never found and a fresh one is built.

**Alive?** Published last on 2024-08-22; the plugin's source last changed on 2024-07-26; the repository is not archived and its 2026 commits are dependency bumps. Maintained, not developed.

**Q4.** By number; `hasIndexingErrors` and `block.hash` are there for the app to compare. Reorganised blocks are rolled back by the indexer; a client holding an answer is not told.

**Q5.** A deployment is one chain. The plugin keys its floor by subgraph.

**Q7, Q8.** No beat. The plugin costs no request: one more field in each query.

**UNVERIFIED:** what the decentralised network's gateway does with `number_gte` when the indexer it picks is behind (retry on another indexer, or pass the error on). Not in these repositories.

---

## 9. Others where the design is clear

**eRPC** (a proxy in front of several RPC providers; the same design as C2, one layer down). It polls each upstream's head and advertises one "served tip": the highest block that at least `servedTip.quorum` (default 2) upstreams already have. A request at `latest` has the tag replaced by that number before it is forwarded and before the cache key is made. All DOCS, from the documentation inside the repository at `a472e5c`; the Go code was not walked, and `docs.erpc.cloud` did not resolve from this machine.

- `docs/pages/reference/evm/block-tracking.mdx:12`: "Every upstream sees the chain at a slightly different block. Without coordination, routing a request to the one node that is a block behind causes silent "block not found" failures."
- `docs/pages/config/projects/networks.mdx:266`, `translateLatestTag`: "`"latest"` (plain, EIP-1898 leaf, or an absent selector) replaced with the request's `Head.Latest` before forwarding and cache keying, so `eth_getBlockByNumber("latest")` answers the block `eth_blockNumber` reports."
- `block-tracking.mdx:134`: the per-upstream counters are "forward-only shared counters: `TryUpdate` rejects values ≤ the current value", with a rule for a real rollback of more than 1024 blocks.
- An upstream that lacks the block: "Block-unavailable errors within this distance of upstream head are retryable" (`maxRetryableBlockDistance`, 128; `networks.mdx:281`).
- `eth_blockNumber` is answered from the served tip without a request (`enforceHighestBlock`, default on, per-request header `X-ERPC-Enforce-Highest-Block`; `docs/pages/operation/directives.mdx:180`).

**No header or parameter for "at least block N" was found on an EVM RPC provider.** UNVERIFIED as an absence: one web search of provider documentation (Alchemy, dRPC, QuickNode, Infura) turned up nothing of the kind, which is not proof. What exists in the standard is EIP-1898 (section 11), which pins and does not floor.

**Sui, `@mysten/sui` 3.0.1.** After a write the app waits until the endpoint it reads from can return the transaction, then reads. `waitForTransaction` polls `getTransaction({ digest })` on the same client at 0, 300, 600, 1500, 3500 ms and then every 2 s, for 60 s (SOURCE `src/client/core.ts:407-468`: `const schedule = pollSchedule ?? [0, 300, 600, 1500, 3500]`). DOCS `docs/clients/core.md:164` (in the package): "Use `waitForTransaction` before reading your own writes. List queries can trail it on either transport, so poll them". It is a wait on the reader, not a floor on the read: nothing ties the next read to the endpoint or the checkpoint that answered the wait.

**CosmJS, `@cosmjs/stargate` 0.39.0.** The raw query says its height and can ask for one: `queryAbci(path, request, desiredHeight?)` resolves to `{ value, height }`, "The response contains the actual height of the query" (SOURCE `build/queryclient/queryclient.d.ts:66-73`, `queryclient.js:33-50`). The typed layer that every module extension uses drops it: `const response = await base.queryAbci(path, data, undefined); return response.value;` (`build/queryclient/utils.js:29-35`).

**Starknet.js 10.8.0.** A provider-wide default that the app sets: `blockIdentifier`, `BlockTag.LATEST` by default (SOURCE `dist/index.mjs:355, 6096`: `this.blockIdentifier = blockIdentifier ?? channelDefaults.options.blockIdentifier`), used by every read that names none. Nothing learned per tick.

---

## 10. `eth-defi` (Python): the race, named

The earlier survey said it "names the race". It does, with dated incidents. SOURCE `web3-ethereum-defi` 1.1, commit `fd0f2b0`:

- `eth_defi/provider/receipt.py:48-50`: "Avoids read-after-write races on MultiProvider setups where writes go to a sequencer / transaction provider and reads go to lagging public RPCs."
- `eth_defi/provider/receipt.py:62-66`: "Half a second is not enough for all backend nodes behind a load-balanced RPC endpoint (lb.drpc.org and similar) to apply the new block, so an `eth_call` issued right after the wait could still read pre-transaction state. Observed on Arbitrum 2026-06-10: `allowance()` returned 0 immediately after a confirmed `approve()`".
- `eth_defi/provider/receipt.py:78-80`: "its Lagoon NAV transaction mined two seconds after broadcast, but the Derive RPC reported a chain head 139 blocks behind that receipt for the whole 120-second wait."
- `eth_defi/provider/broken_provider.py:175-177`: "Because low quality providers may lose the block of this block number on the subsequent API calls, we add some number of delay or confirmations to the chain tip".

Its remedies are a third design, neither a pin at the head nor a floor:

- Wait longer after a write: every read provider must report the receipt plus `max(ceil(25 s / block time), 2)` confirmations (`DEFAULT_CONFIRMATION_BLOCK_COUNT = 2`, `DEFAULT_CONFIRMATION_BLOCK_TIME = 25.0`, `receipt.py:44-73`).
- Read behind the tip: `get_almost_latest_block_number()` returns the head minus `get_block_tip_latency(web3)` and the read names that number (20 blocks on Arbitrum, `broken_provider.py:39-43`). It also raises if the number drops by more than 10 000 blocks, on the theory that a failover reached another chain (`broken_provider.py:155-160, 204-211`).
- Retry by message: "header not found" is in `DEFAULT_RETRYABLE_RPC_ERROR_MESSAGES` (`eth_defi/middleware.py:172`), and the comment at `:146` records another spelling of the same condition from a provider: `{'message': 'upstream does not have the requested block yet', 'code': -32603}`.

---

## 11. EIP-1898 and what a geth node answers

- The block parameter of the state-reading methods may be an object `{ blockNumber }` or `{ blockHash, requireCanonical? }`. DOCS `ethereum/EIPs`, `EIPS/eip-1898.md:48`: "If `requireCanonical` is `true`, the callee SHOULD additionally raise a JSON-RPC error if the block is not in the canonical chain (the recommended error code is `-32000: Invalid input` …)". Its motivation, line 18: "This allows clients to maintain a coherent picture of blockchain state that they are interested in, even in the presence of reorgs".
- geth's three answers (SOURCE `eth/api_backend.go`, commit `2b9fa27`): by number, a block it does not have: `errors.New("header not found")` (line 258); by hash, unknown: `"header for hash not found"` (lines 133, 280); by hash with `requireCanonical`, known and not canonical: `"hash is not currently canonical"` (lines 136, 283).
- Of the analogs here only `ether-state` sends `requireCanonical`. ethers can send a hash and cannot say `requireCanonical`.

---

## Corrections to the earlier survey

1. **"redux-multicall pins fetches to a block and retries 'header not found'."** True, and narrower than it sounds. The block is the one the app hands the updater; the library learns no head and has no floor. The retry has no limit, waits a random 1–2.5 s, and fires for any error with code -32000 and for any error without a message, not only for "header not found". It stops when a fetch for another block starts, after one more stray request. It does not use `tryBlockAndAggregate`, and it ignores the block number the multicall contract returns.
2. **Uniswap's fast-forward.** It existed (tag `v4.266.2`): the receipt's block raised the block the multicall updater fetched at. In the interface today it is dead code: `fastForward` has no caller, redux-multicall is not a dependency, reads are unpinned wagmi hooks, and a transaction triggers a plain refetch.
3. **"The Python `eth-defi` names the race."** Confirmed, quotes above. Its fix is to wait for confirmations on every read provider and to read behind the tip, not to pin or to floor.
4. **"Solana `context.slot` … a position stamp on a value: refuse an answer older than the one held."** Confirmed and stronger than the survey knew: kit 8.6.0 ships that refusal itself (`create…WithInitialValueAndSlotTracking`, `@solana/react` `useTrackedData*`), RAN. Two limits: it compares only within one value fed by a fetch and a subscription (a plain request compares nothing), and an equal slot replaces the value held except in the TanStack bridge.
5. **"PAPI `{value, block}` … refuse an answer older than the one held."** Imprecise. `{ block, value }` is what `watchValue` and `watchEntries` emit; `getValue` resolves to the bare value. PAPI refuses nothing by comparing positions: emissions are in order because one subscription reads block after block, and at `best` the block can go to a lower number on a reorg.
6. **ethers `FallbackProvider` and backends' block heights.** It tracks a height and never lets `getBlockNumber()` go back, and it does not use that height to refuse a backend for a read: `waitForSync` is called once, at start, with 0. A backend that is behind is caught only by a quorum above 1, as a failed read.

---

## What no question asked about, and a library like ours might want

- **A batch that proves its block** (`ether-state`): one more sub-call in the multicall, `getBlockNumber()`, compared with the pinned number. It catches a node or proxy that ignored the block parameter, at no extra request.
- **Pin by hash with `requireCanonical`** (`ether-state`, EIP-1898): a read on a reorganised block fails with its own error instead of answering from the other branch. geth tells the three cases apart by message.
- **Do not retry a head that has passed** (`ether-state`): after "header not found" the watcher takes the head current at the retry, not the old one. redux-multicall does the opposite and keeps asking for block N until a newer block arrives.
- **The floor as a request argument the node enforces** (Solana `minContextSlot`, The Graph `number_gte`): the server refuses and says where it is (`data.contextSlot`; "has only indexed up to block number N"). EVM JSON-RPC has no such argument; naming the block number is the nearest thing, and "header not found" is its refusal.
- **A floor per value that outlives the reader** (`@solana/react`): the comparison is against the slot of the value in the cache, because the store that tracked the high-water mark dies on a remount. The comment in `useTrackedDataQuery.ts` describes the exact bug it closes.
- **A boolean for "not from the latest block"** (redux-multicall `syncing`): the value's block against the head, exposed to every reader, where R11's situation 5 hides it.
- **The served tip with a quorum** (eRPC): pin to the highest block that at least two backends have, not to the highest any backend reported, so that the pinned block is one the next request can be answered at.
- **A stray request after a cancelled retry** (redux-multicall, RAN) and **a block argument silently replaced** (the Graph plugin, RAN): two real defects of the mechanisms above, worth a test in any implementation of the same idea.
- **Reading behind the tip** (`eth-defi`): for readers that do not need the newest block, a fixed latency removes the race at the price of staleness. It is what a backend job does; a UI cannot.
- **ethers shares identical requests for 250 ms, except `call()`**: a time window, so the shared answer can be one block old just after a block lands (RAN).

---

## Table

One row per analog, one short cell per question.

| Analog                             | 1. Which block; who chooses                                          | 2. Result says its position                                                        | 3. Older answer refused; floor; block missing                                                                                 | 4. Reorg                                            | 5. Chain in the key; on a switch                                                          | 6. After own transaction                                                                         |
| ---------------------------------- | -------------------------------------------------------------------- | ---------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------- | ----------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------ |
| redux-multicall 1.1.8              | A number the app passes; all calls of a tick share it                | In the store and the lowest hook (`blockNumber`); public hooks give `syncing` only | Refused by the reducer; no floor of its own; "header not found" retried forever at 1–2.5 s                                    | Number only                                         | `callResults[chainId][callKey]`; nothing cleared, late answers land under their own chain | Nothing in the library                                                                           |
| Uniswap interface, 2023            | Head from `provider.on('block')`, never back                         | as redux-multicall                                                                 | as redux-multicall; floor = head seen or fast-forwarded                                                                       | Number only                                         | Block is `undefined` until the new chain's first head                                     | `fastForward(receipt.blockNumber)`: reads refetched at that block or later                       |
| Uniswap interface, today           | `latest` (wagmi hooks, unpinned)                                     | No                                                                                 | No                                                                                                                            | No                                                  | wagmi's (other group)                                                                     | Refetch by transaction type, no block                                                            |
| ethers 6.17.0                      | `"latest"`, the node, per request; app may pass `blockTag`           | No                                                                                 | No; `FallbackProvider.getBlockNumber()` never back but reads unchecked; no retry                                              | Number or tag; hash possible, no `requireCanonical` | One provider, one network; `NETWORK_ERROR` on a change                                    | Nothing (`waitForBlock` is a stub)                                                               |
| Drift 1.0.2                        | `latest` unless passed                                               | No                                                                                 | No; a read with no block is cached with no expiry                                                                             | As passed                                           | `[chainId, kind, {address, args, block, fn}]`; chain id asked once and kept               | `cache.invalidateRead` by hand                                                                   |
| ether-state 0.3.1                  | The client's head, by hash; the library, per head                    | Watched calls: `{ value, block }`; one-off calls: no                               | Head never back; batch verifies its block number; "header not found" retried, a watch moves to the current head               | `{ blockHash, requireCanonical: true }`             | One client, one chain; chain id in the request key                                        | Nothing                                                                                          |
| Solana kit 8.6.0 / web3.js 3.2.1   | Node's newest at the commitment (`confirmed`); no pin                | `context.slot` in every state response                                             | Tracked values: older slot dropped; floor `minContextSlot`, node answers -32016 with its slot; no retry                       | Slot and commitment, no hash                        | One client, one cluster; no cache                                                         | Possible by hand (`confirmTransaction` context → `minContextSlot`); kit's confirm drops the slot |
| PAPI 3.3.0                         | `at: best / finalized (default) / hash`; the app, per read           | `watchValue`: `{ block, value }`; `getValue`: no                                   | Order by construction; `best` may go back; `BlockNotPinnedError`, retried for `best`/`finalized`                              | Hash; pruned blocks stay readable until unpinned    | One client, one chain                                                                     | Tx events give `block.hash`; read `at` it (a pin)                                                |
| dedot 1.4.1                        | `best` by default, or `client.at(hash)`                              | No                                                                                 | As PAPI; archive fallback for a named hash                                                                                    | Hash                                                | One client; answers cached under `hash::operation`                                        | By hand, `client.at(hash)`                                                                       |
| The Graph (+ block-tracking 2.0.6) | Indexer's latest; app may pin by number or hash                      | `_meta.block` when asked                                                           | Plugin raises `number_gte` to the highest block seen, does not drop answers; behind → "has only indexed up to block number N" | Number (hash optional)                              | Floor per subgraph                                                                        | `number_gte: receipt block` by hand; the plugin does not take it                                 |
| eRPC                               | `latest` replaced by the served tip (highest block 2 upstreams have) | No (it is a proxy)                                                                 | Counters forward-only; missing block retried on another upstream                                                              | Number; reorg rules in the tracker                  | Per network                                                                               | Nothing                                                                                          |
| Sui 3.0.1                          | Endpoint's latest                                                    | No                                                                                 | No                                                                                                                            | —                                                   | One client                                                                                | `waitForTransaction`: poll until the reader has it                                               |
| CosmJS 0.39.0                      | Latest, or `desiredHeight`                                           | `queryAbci`: `{ value, height }`; typed queries drop it                            | No                                                                                                                            | Height                                              | One client                                                                                | Nothing                                                                                          |
| eth-defi 1.1 (Python)              | Head minus a tip latency, as a number                                | No                                                                                 | Retries "header not found"; raises on a 10 000-block drop                                                                     | Number                                              | Cache keyed by chain id                                                                   | Wait for confirmations on every read provider                                                    |

### The names each ecosystem uses

**For the position of a read:**

- EVM JSON-RPC: `blockNumber`, block tag (`latest`, `safe`, `finalized`), `blockHash` (EIP-1898).
- redux-multicall: `blockNumber`, `fetchingBlockNumber`, `latestBlockNumber`; `syncing` for "not from the latest block".
- ethers: `blockTag`; `#height` inside `FallbackProvider`.
- ether-state: `BlockHead`, `block`, `observedAt`.
- eRPC: served tip, `Head`, `Firm`.
- Solana: `slot`, `context.slot`, the response context; commitment (`processed`, `confirmed`, `finalized`).
- Polkadot: `at`, `best`, `finalized`, `BlockInfo`, pinned block.
- The Graph: `_meta.block.number`, `_meta.block.hash`, `Block_height`.
- Cosmos: `height`.
- Sui: checkpoint.
- Starknet: `blockIdentifier`.

**For "at least this new":**

- Solana: `minContextSlot`; the refusal is `MinContextSlotNotReached` (-32016) with `contextSlot`. In kit's code: `lastUpdateSlot`, "slot tracking", "slot high-water mark", "slot floor", "slot-dedupe".
- The Graph: `number_gte`; in the plugin `minBlock`, "block tracking".
- Uniswap: `fastForward`.
- ethers: `waitForSync` and `outOfSync` (start only), `waitForBlock` (not implemented).
- eRPC: `enforceHighestBlock`, `translateLatestTag`, `maxRetryableBlockDistance`, `ErrUpstreamBlockUnavailable`.
- eth-defi: "read-after-write race", confirmation block count, block tip latency, "almost latest".
- Sui: `waitForTransaction`, "read-after-write".
- Polkadot: no such notion; a block is pinned, held, unpinned, pruned (`BlockNotPinnedError`).
- ether-state: `BlockUnavailable`, `requireCanonical`.
- geth's refusals: "header not found", "header for hash not found", "hash is not currently canonical".

---

### Files in place

- `/Users/andriytyurnikov/Code/MagosCryptos/heavy/spikes/analogs/block-position/package.json` (exact versions; `bun run probes`)
- `/Users/andriytyurnikov/Code/MagosCryptos/heavy/spikes/analogs/block-position/probe-redux-multicall.mjs`
- `/Users/andriytyurnikov/Code/MagosCryptos/heavy/spikes/analogs/block-position/probe-ethers.mjs`
- `/Users/andriytyurnikov/Code/MagosCryptos/heavy/spikes/analogs/block-position/probe-drift.mjs`
- `/Users/andriytyurnikov/Code/MagosCryptos/heavy/spikes/analogs/block-position/probe-ether-state.mjs`
- `/Users/andriytyurnikov/Code/MagosCryptos/heavy/spikes/analogs/block-position/probe-solana-kit.mjs`
- `/Users/andriytyurnikov/Code/MagosCryptos/heavy/spikes/analogs/block-position/probe-graph-block-tracking.mjs`
- Not written: `/Users/andriytyurnikov/Code/MagosCryptos/heavy/spikes/analogs/block-position/FINDINGS.md` (refused by the harness; its text is above).
- Clones: `/private/tmp/claude-501/-Users-andriytyurnikov-Code-MagosCryptos-heavy/bb2ce497-c0de-4ae8-8281-4048b01cfd98/scratchpad/analogs/block-position/`

Nothing else in the repository was touched and no git command that changes it was run. No request used the `.env` endpoints; GitHub was read unauthenticated.

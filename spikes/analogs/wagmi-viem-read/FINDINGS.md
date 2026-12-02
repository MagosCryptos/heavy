# wagmi and viem, the read side

Group `wagmi-viem-read`. Written 2026-12-02.

## Versions

| Package                                   | Pinned (what the app has installed)                | Latest on npm today | Does the newer one change an answer                                                                                                                                                 |
| ----------------------------------------- | -------------------------------------------------- | ------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `@wagmi/core`                             | 3.6.9 (tag `@wagmi/core@3.6.9`, commit `164957ee`) | 3.6.10              | No. The diff of `packages/core/src` touches `connectors/injected.ts` and one line of `createConfig.ts` (`emitter.off('connect', connect)`), nothing in `query/` or the read actions |
| `wagmi` (React hooks, source only)        | 3.7.11                                             | 3.7.12              | No. The diff of `packages/react/src` is `version.ts`                                                                                                                                |
| `viem`                                    | 2.58.6 (tag `viem@2.58.6`, commit `e0f3e8fa`)      | 2.58.8              | No. Outside `tempo/`, `chains/` and tests the diff of `src` is `constants/abis.ts` (ERC-4626 metadata), `errors/version.ts`, the changelog                                          |
| `@tanstack/query-core` (under the probes) | 5.108.4                                            | 5.108.4             |                                                                                                                                                                                     |

Source paths below are relative to the package as installed in `node_modules` (`viem` ships its `src` at the package root, so `actions/public/call.ts` is `src/actions/public/call.ts` in the repository). The clones of both repositories at the pinned tags are in the scratch directory and were compared with the installed files (`query/` and `utils/buildRequest.ts` are identical).

## The probes

`bun run probes` in this directory runs the nine files of `probes/` (about six seconds, no network). Each node is `probes/lib.mjs`'s fake: viem's `custom` transport over a `request` function that records every JSON-RPC request and answers `eth_call` (plain and Multicall3 `aggregate3`), `eth_getBalance`, `eth_blockNumber`, `eth_chainId` from the node's state as the request arrives. The React hooks are not run: where a probe says "hook-like" it does by hand the two lines the hook adds, which are quoted from the hook's source beside it. Probes 04 and 05 use real timers of 20 to 600 ms, so a count of polls in them can differ by one on a loaded machine; what was emitted does not.

Marks: **RAN** (probe and the lines it printed), **SOURCE**, **DOCS**, **UNVERIFIED**.

---

## 1. C3: the chain in the key

**What is in the key.** A two-element array: the action's name, then one object holding every option the caller passed except `abi`, `config`, `connector`, `query`, `watch` and the TanStack option names. So `address`, `functionName`, `args`, and when passed `chainId`, `blockNumber`, `blockTag`, `account`, `stateOverride`, `scopeKey`. The ABI is not in the key. Nothing is added that the caller did not pass: with no `chainId` the key has no chain.

- SOURCE `@wagmi/core@3.6.9` `src/query/readContract.ts:91`: `return ['readContract', filterQueryOptions(options)] as const`
- SOURCE `src/query/getBalance.ts:56`: `return ['balance', filterQueryOptions(options)] as const`
- SOURCE `src/query/utils.ts:81-84`: `abi, config, connector, query, watch,` / `...rest` / `if (connector) return { connectorUid: connector?.uid, ...rest } as never`
- SOURCE `src/query/readContracts.ts:98-101`, each contract loses its `abi` and takes the options' chain when it names none: `const chainId = rest.chainId ?? options.chainId` / `contracts.push({ ...rest, ...(chainId ? { chainId } : {}) })`
- RAN `01-key-chain.mjs`:
  - `1a readContract key, no chainId:  ["readContract",{"address":"0x1111…","functionName":"balanceOf","args":["0xaAaA…"]}]`
  - `1b readContract key, chainId 10:  [… ,"chainId":10}]`
  - `1c … with what a caller may add:  [… "chainId":1,"blockNumber":"123n","account":"0xaAaA…","scopeKey":"mine"}]` (the `query: { staleTime }` passed with it is not there)
  - `1g balance key, no chainId:  ["balance",{"address":"0xaAaA…"}]`

**In the React hooks the chain comes from `useChainId`.** Every query hook computes `parameters.chainId ?? chainId` and hands it to the options builder, and `useChainId` is a `useSyncExternalStore` over the config store's `chainId`. So a hook's key always has a chain, and a switch re-renders the hook with a new key.

- SOURCE `wagmi@3.7.11` `src/hooks/useReadContract.ts:67-71`: `const chainId = useChainId({ config })` / `const options = readContractQueryOptions(config, {` / `chainId: parameters.chainId ?? chainId,`
- SOURCE `src/hooks/useChainId.ts:26-29`: `return useSyncExternalStore(` / `(onChange) => watchChainId(config, { onChange }),` / `() => getChainId(config),`
- SOURCE `src/hooks/useReadContracts.ts:70`: `chainId: parameters.chainId ?? contractsChainId ?? chainId,`
- RAN `01-key-chain.mjs` (the hook's two lines done by hand): `3a hook-like, on chain 1: shows "111n" | key [… "chainId":1}]`, `3b right after the switch: data undefined status pending fetchStatus fetching`, `3c once the new read landed: shows "999n" | key [… "chainId":10}]`, `3d the cache still holds both: chainId 1 -> "111n" ; chainId 10 -> "999n"`

**In `@wagmi/core` alone, nobody does it.** `readContractQueryOptions(config, options)` puts no chain in the key. The action resolves the chain when the query function runs (`config.getClient({ chainId })`, which falls back to the store's current chain). So one key serves whatever chain is current at the time of each fetch: after `switchChain` the query keeps showing the other chain's answer with no refetch, and the next refetch overwrites it under the same key.

- SOURCE `@wagmi/core@3.6.9` `src/actions/readContract.ts:53-54`: `const { chainId, ...rest } = parameters` / `const client = config.getClient({ chainId })`
- SOURCE `src/createConfig.ts:131`: `const chainId = config.chainId ?? store.getState().chainId`
- SOURCE `src/actions/readContracts.ts:51`: `const chainId = contract.chainId ?? config.state.chainId`
- RAN `01-key-chain.mjs`: `2a core alone, on chain 1 : shows "111n"`, `2b after switchChain to 10 : shows "111n" | requests chain1 1 chain10 0 | queries in the cache 1`, `2c after a refetch by hand: shows "999n" | requests chain1 1 chain10 1 | queries in the cache 1 (the same key now holds the other chain's answer)`

**A fetch in flight when the chain changes is not cancelled.** wagmi's query function passes no abort signal to viem, so TanStack has nothing to abort. With a hook the observer moves to the new key and the old read lands under the old chain's key (correctly filed, shown by nobody). With core alone and no chain in the key, the read begun on chain 1 lands and is shown while the config says chain 10.

- SOURCE `@wagmi/core@3.6.9` `src/query/readContract.ts:47`: `// TODO: Support 'signal' once Viem actions allow passthrough`
- RAN `01-key-chain.mjs`: `4a core alone, the chain switched mid-read: config chain 10 , shown "111n" (chain 1's answer) | requests chain1 1 chain10 0`, `4b hook-like, right after the switch: the chain-1 query is fetching (not cancelled)`, `4c later: shown "999n" (chain 10's) | the chain-1 query landed under its own key with "111n"`

## 2. C2: the block of a call

**With no block named, viem sends the tag `latest`**, for `eth_call`, `eth_getBalance` and a multicall alike. The one client-level default is `experimental_blockTag`; a chain that declares `experimental_preconfirmationTime` defaults it to `pending`. It is a tag, never a number.

- SOURCE `viem@2.58.6` `actions/public/call.ts:188`: `blockTag = client.experimental_blockTag ?? 'latest',` (the same line at `:441` for the batch, and `actions/public/getBalance.ts:96`)
- SOURCE `clients/createClient.ts:315-318`: `const experimental_blockTag =` / `parameters.experimental_blockTag ??` / `(typeof chain?.experimental_preconfirmationTime === 'number'` (then `? 'pending'`)
- RAN `02-block-of-call.mjs`: `1 plain client: node eth_call balanceOf block="latest"`, `1 plain client: node eth_getBalance ["0xaAaA…","latest"]`, `1 plain client: node eth_call aggregate3[balanceOf, balanceOf] block="latest"`, `3 experimental_blockTag: 'safe': node eth_call balanceOf block="safe"`, `3 a chain with experimental_preconfirmationTime: node eth_call balanceOf block="pending"`

**Neither library pins the reads of a render or a period to one block number.** No read action asks the head first, and wagmi's query functions pass through only what is in the key. Where I looked: in `viem/actions/public/` the only files that call `getBlockNumber` are `getTransactionConfirmations.ts`, `simulateCalls.ts`, `watchEvent.ts`, `watchContractEvent.ts`, `watchBlockNumber.ts`; in `@wagmi/core/src/actions`, `src/query`, `createConfig.ts` and `wagmi/src/hooks`, `getBlockNumber|watchBlockNumber|watchBlocks` appear only in the block-number and block actions and hooks themselves.

- RAN `02-block-of-call.mjs`: `6 wagmi core: node eth_call aggregate3[balanceOf] block="latest"` (three lines, one per action)
- RAN `04-beat.mjs`: `5 with the recipe, two new heads: 2 more eth_call, each sent at latest (the head that set it off is not passed on to the read)`

**The chunks of one multicall are not of one block.** `multicall` splits by calldata bytes (`batchSize`, default 1024) and sends each chunk as its own `eth_call` with the same block parameter, which is `latest` unless the caller named a number. On a node whose head moves between requests the chunks answer from different blocks. Calls inside one `aggregate3` are of one block, since it is one `eth_call`.

- SOURCE `actions/public/multicall.ts:168`: `const batchSize = parameters.batchSize ?? batch.batchSize ?? 1024`; `:200`: `currentChunkSize > batchSize &&`
- RAN `02-block-of-call.mjs`: `5 multicall of 5 calls, batchSize 80, client batch off: 3 eth_call, every one at latest | the answers say they were read at blocks ["500n","500n","501n","501n","502n"]` (the same with the client's batch on)
- RAN: an explicit number does go to every chunk: `4 blockNumber 19000000n: node eth_call aggregate3[balanceOf] block="0x121eac0"`

**No read action's result carries the block it was answered at.** `readContract` returns the decoded value, `multicall`/`readContracts` rows are `{ result, status }` (or `{ error, result, status }`), wagmi's `getBalance` adds `decimals` and `symbol`. viem's `multicall3Abi` holds `aggregate3`, `getEthBalance` and `getCurrentBlockTimestamp`, and the batches viem builds contain only the callers' calls: no block number is asked alongside.

- RAN `02-block-of-call.mjs`: `1 readContract returned "1000n" (typeof bigint: the answer only, no block beside it)`, `6 readContracts -> [{"result":"1000n","status":"success"},…]`, `6 getBalance -> {"decimals":18,"symbol":"ETH","value":"1000n"}`
- SOURCE `viem@2.58.6` `constants/abis.ts:24,51,63` (the three function names of `multicall3Abi`)

## 3. C1: sharing

**viem does not dedupe `eth_call` by default.** `buildRequest` wraps every request in `withDedupe`, which is off unless the request says `dedupe: true`. It is in-flight only (the entry is deleted when the promise settles), keyed by the transport instance's uid and the stringified `{ method, params }`, in a module-level LRU of 8192.

- SOURCE `utils/buildRequest.ts:133`: `dedupe = false,`; `:156-157`: `const requestId = dedupe` / `? hashString(`${uid}.${stringify(args)}`)`
- SOURCE `utils/promise/withDedupe.ts:16-19`: `if (!enabled || !id) return fn()` / … / `const promise = fn().finally(() => promiseCache.delete(id))`
- The methods viem's own actions mark (search: `grep -rn dedupe actions clients utils types experimental`): always `eth_chainId`, `eth_getTransactionReceipt`, the by-hash transaction lookups, the raw-transaction lookup, block and block-transaction-count by hash, `eth_accounts`, `eth_requestAccounts`, `wallet_getPermissions`, `wallet_getCallsStatus`, `wallet_addEthereumChain`; only when a block number or hash is named: block by number, `getCode`, `getTransactionCount`, `getFeeHistory`, `getBlockReceipts`. `eth_call`, `eth_getBalance`, `eth_blockNumber` are not among them (`actions/public/call.ts`, `getBalance.ts` have no `dedupe`).
- RAN `03-sharing.mjs`: `1 no batch, the same readContract twice at once: 2 eth_call`, `1 the same with blockNumber 5n on both: 2 eth_call`, `1 the same getBalance twice at once: 2 eth_getBalance`, `3 getChainId twice at once: 1 eth_chainId`, `3 and once more after it landed: 2 eth_chainId in all (in flight only)`
- An opt-in exists per call: an action hands `requestOptions` to the transport. RAN: `1 the same readContract twice at once, each with requestOptions: { dedupe: true }: 1 eth_call, answers 1000 1000`, `1 and once more after it landed: 2 eth_call in all (in flight only, nothing kept)`

**`batch: { multicall: true }` aggregates, it does not merge.** Every `call` that is a plain read (calldata and `to`, no `nonce`/`gas`/`value`, no block hash, no block overrides) is queued in a scheduler keyed by client uid, block parameter, request options and state override. The queue goes out as one `aggregate3` `eth_call` after `wait` ms (default 0, one `setTimeout(0)`), or earlier, before a call that would take the queued calldata past `batchSize` bytes (default 1024). Two identical calls are two entries of the batch. `deployless: true` sends the Multicall3 bytecode as a contract-creation `eth_call` for chains with no Multicall3. `wagmi`'s `createConfig` turns the batch on for every client it makes.

- SOURCE `actions/public/call.ts:464-474`: `const blockId = typeof block === 'string' ? block : JSON.stringify(block)` … `id: `${client.uid}.${blockId}.${getRequestOptionsId(requestOptions)}${stateOverrideKey}`,` … `shouldSplitBatch: (size) => size > batchSize * 2,` (the size is counted in hex digits, two per byte)
- SOURCE `clients/createClient.ts:265-271`: `/** The maximum size (in bytes) for each calldata chunk. @default 1_024 */` … `/** The maximum number of milliseconds to wait before sending a batch. @default 0 */`
- SOURCE `@wagmi/core@3.6.9` `src/createConfig.ts:185`: `batch: properties.batch ?? { multicall: true },`
- RAN `03-sharing.mjs`: `2 batch.multicall, the same readContract twice at once: node eth_call aggregate3[balanceOf, balanceOf] block="latest"`, `2 one after the other (wait: 0 is one setTimeout(0)): 2 eth_call`, `2 wait: 30, calls 10 ms apart: node eth_call aggregate3[balanceOf, balanceOf] block="latest"`, `2 deployless: true: eth_call has to = undefined , data of 6446 bytes`
- Three block parameters at once make three requests, and one that names a block older than the chain's Multicall3 goes out unbatched (`call.ts:312` catches `ChainDoesNotSupportContract`): `2 three block parameters at once, a batch each: node eth_call balanceOf block="0x5"` / `… aggregate3[balanceOf] block="latest"` / `… aggregate3[balanceOf] block="safe"`
- With the batch on, `getBalance` is a Multicall3 `getEthBalance` in the same batch, not `eth_getBalance`. SOURCE `actions/public/getBalance.ts:107`: `if (client.batch?.multicall && client.chain?.contracts?.multicall3) {`. RAN `02-block-of-call.mjs`: `2 batch.multicall client: node eth_call aggregate3[balanceOf, getEthBalance] block="latest"`
- With the batch on, the `multicall` action also queues its calls one by one in a scheduler of its own, so concurrent `multicall`s (wagmi's `readContracts`) merge into one `aggregate3`, separate from the one the single `call`s share. SOURCE `actions/public/multicall.ts:232-234`: `const batching = Boolean(client.batch?.multicall)` / `const batches = batching` / `? chunkedCalls.flatMap((calls) => calls.map((call) => [call]))`. RAN: `2 two multicall actions and a readContract at once: node eth_call aggregate3[balanceOf, balanceOf, balanceOf] block="latest"` and `… aggregate3[balanceOf] block="latest"`

**The http transport's `batch`** is JSON-RPC batching: requests made within `wait` ms (default 0) to one `http()` instance and URL go in one POST as an array, up to `batchSize` (default 1000) requests. It merges nothing either.

- SOURCE `clients/transports/http.ts:125`: `const { batchSize = 1000, wait = 0 } =`; `:153`: `id: `${batchId}.${url_}.${getSignalId(options?.signal)}`,`
- RAN `03-sharing.mjs` (a fake `fetchFn`): `4 http, no batch: 3 POSTs: eth_call ; eth_call ; eth_blockNumber`, `4 http, batch: true: 1 POST: [eth_call, eth_call, eth_blockNumber]`

**`getBlockNumber`'s `cacheTime`** is the one response cache on the read side: the answer of `eth_blockNumber` is kept per client uid for `client.cacheTime` ms, and concurrent askers share the promise. The default is `min(pollingInterval, blockTime / 2)`: 4000 ms on mainnet.

- SOURCE `actions/public/getBlockNumber.ts:56-63`: `{ cacheTime = client.cacheTime }: GetBlockNumberParameters = {},` … `{ cacheKey: cacheKey(client.uid), cacheTime },`
- SOURCE `clients/createClient.ts:327-328`: `const cacheTime =` / `parameters.cacheTime ?? Math.min(pollingInterval, Math.floor(blockTime / 2))`
- RAN `03-sharing.mjs`: `3 client.cacheTime 4000 pollingInterval 4000`, `3 getBlockNumber three times within cacheTime: 1 eth_blockNumber`, `3 getBlockNumber({ cacheTime: 0 }): 2 eth_blockNumber in all`, `3 another client of the same node: 3 eth_blockNumber in all (the key is the client uid)`

**With TanStack on top:** two observers of one key share one fetch; two keys that issue the same call do not share an answer. With wagmi's default batch they share a request (the call is in the `aggregate3` twice); with the batch off they are two `eth_call`s.

- RAN `03-sharing.mjs`: `5 two observers, one key: node eth_call aggregate3[balanceOf] block="latest"` / `5 queries in the cache: 1`; `5 three keys that all read balanceOf(bob): node eth_call aggregate3[balanceOf, balanceOf] block="latest"` and `… aggregate3[balanceOf] block="latest"` (two `readContract` keys that differ by `scopeKey`, and a `readContracts` key); `5 batch.multicall: false, two keys that read the same call: 2 eth_call`

**The earlier survey's sentence** ("viem batches `eth_call` but, in the files read, does not dedupe it") holds for the default. It is imprecise in two ways: a caller can opt in per call (`requestOptions: { dedupe: true }`, in flight only), and the batch does not make identical calls one, it sends both in one request.

## 4. C5 and R3: the beat

**wagmi 3 recommends the same hand-written recipe as wagmi 2.** Only `useBlock` and `useBlockNumber` take `watch`; a read hook is refetched per block by an effect the app writes. The docs at the 3.6.9 tag say so in three places, and the write guides say nothing more.

- DOCS https://wagmi.sh/react/guides/read-from-contract (`site/react/guides/read-from-contract.md:97`): "The `useBlockNumber` Hook can be utilized to refetch or invalidate the contract data on a specific block interval."
- DOCS https://wagmi.sh/react/guides/tanstack-query#invalidating-queries (`site/react/guides/tanstack-query.md:214`): "We can invoke `invalidateQueries` inside a `useEffect` with the block number as it's only dependency – this will refetch all rendered balance queries when the `blockNumber` changes."
- DOCS https://wagmi.sh/react/guides/migrate-from-v1-to-v2#removed-watch-property: "The `watch` property was removed from all hooks besides `useBlock` and `useBlockNumber`. … you can compose `useBlock` or `useBlockNumber` along with `React.useEffect` to achieve the same behavior." `site/react/guides/migrate-from-v2-to-v3.md` has no line about `watch`, blocks, refetching or queries (searched `watch|block|invalidat|refetch|query`).
- SOURCE `wagmi@3.7.11` `src/hooks/useBlockNumber.ts:66-79`: `useWatchBlockNumber({` … `onBlockNumber(blockNumber) {` / `queryClient.setQueryData(options.queryKey, blockNumber)`. So `watch` writes each head into the block-number query; it invalidates nothing else.
- RAN `04-beat.mjs`: `5 the head moved, nothing watches it: eth_call 1 (the query does not read again)`, then with `watchBlockNumber` + `invalidateQueries` written in the probe: `5 with the recipe, two new heads: 2 more eth_call, each sent at latest`

**Over http, `watchBlockNumber` polls `eth_blockNumber`** (with `cacheTime: 0`) every `pollingInterval`. `emitOnBegin` defaults to false, so the first head is emitted one interval after the watch starts. A head equal to the last is skipped, a lower one is skipped too. `emitMissed` defaults to true only when the chain declares a `blockTime` and the interval is longer than half of it; then the numbers in between are emitted one by one (numbers only, nothing is fetched for them). Watchers of one client with the same options share one poll.

- SOURCE `actions/public/watchBlockNumber.ts:94,99,110`: `emitOnBegin = false,` / `pollingInterval = client.pollingInterval,` / `emitMissed_ ?? (blockTime !== undefined && pollingInterval > blockTime / 2)`; `:150-154`: `prevBlockNumber === undefined ||` / `blockNumber > prevBlockNumber` / `emit.onBlockNumber(blockNumber, prevBlockNumber)`
- RAN `04-beat.mjs`: `2 emitOnBegin default (false): after 10 ms 0 eth_blockNumber asked, emitted []`, `2 after the first interval: asked 1 emitted ["100(prev undefined)"]`, `2 the head stood still for two more polls: asked 4 emitted ["100(prev undefined)"]`, `2 the head jumped 100 -> 103 (…emitMissed is false): emitted [… ,"103(prev 100)"]`, `2 a poll answered 101 after 103: emitted [… "103(prev 100)"] (nothing new: a lower number is skipped)`, `2 emitOnBegin + emitMissed, head 100 -> 103: emitted ["100n","101n","102n","103n"]`, `2 two watchers, same client and options, 50 ms: 2 eth_blockNumber (one poll for both)`
- `watchBlocks` polls `eth_getBlockByNumber(latest)` the same way; its catch-up fetches the missed blocks ten at a time and, by default, gives up beyond 100 missed. SOURCE `actions/public/watchBlocks.ts:140-141`: `// The default catches up at most 100 blocks, so a long gap, such as a` / `// device waking from sleep, skips to the latest block.`

**Over a WebSocket it subscribes `eth_subscribe newHeads`** and emits every head pushed, with no comparison to the last: a lower number is emitted. The watch chooses subscription only when the client's transport (or the first transport of a `fallback`) is `webSocket` or `ipc`. `watchBlocks` in this mode fetches the block by the pushed number before it emits. viem's socket pings every 30 s, reconnects up to 5 times 2 s apart, and subscribes again after a reconnect; I found no check for a subscription that goes silent (searched `utils/rpc/socket.ts` and `clients/transports/webSocket.ts` for `timeout|silence|idle|stale`: only the per-request 10 s timeout).

- SOURCE `actions/public/watchBlockNumber.ts:185-190`: `params: ['newHeads'],` … `emit.onBlockNumber(blockNumber, prevBlockNumber)` / `prevBlockNumber = blockNumber`
- SOURCE `actions/public/internal/watchTransport.ts:19-28` (`shouldPoll`)
- SOURCE `utils/rpc/socket.ts:113-116`: `const { interval: keepAliveInterval = 30_000 } =` … `const { attempts = 5, delay = 2_000 } =`
- RAN `04-beat.mjs` (a transport whose `type` is `'webSocket'` with a fake `subscribe`): `4 over a socket: subscribe params ["newHeads"] | eth_blockNumber asked 0`, `4 pushed 101, 102, 101: emitted ["101(prev undefined)","102(prev 101)","101(prev 102)"] (the lower head is emitted too)`

**The poll runs in a hidden tab.** `poll` is `await fn(); await wait(interval); poll()` with no look at the document; `visibilit|document|\.hidden` has no match in `viem/actions`, `viem/utils`, `viem/clients`. What the browser itself does to timers of a hidden tab is outside viem.

- SOURCE `utils/poll.ts:33-38`
- RAN `04-beat.mjs` (a fake `document` saying hidden): `3 document.visibilityState 'hidden' for 90 ms at pollingInterval 20: 4 eth_blockNumber asked`
- UNVERIFIED: that the refetch an `invalidateQueries` sets off also runs in a hidden tab. That is TanStack's rule, not read or run here.

**A client's `pollingInterval` is derived from the chain's block time**: half of `chain.blockTime` (12 s when the chain declares none), clamped to 500 … 4000 ms. `fallback` takes the client's, defaulting to 4000.

- SOURCE `clients/createClient.ts:320-326`: `const blockTime = chain?.blockTime ?? 12_000` / `const defaultPollingInterval = Math.min(` / `Math.max(Math.floor(blockTime / 2), 500),` (then `4_000,`)
- RAN `04-beat.mjs`: `1 Ethereum: chain.blockTime 12000 -> pollingInterval 4000 cacheTime 4000`, `1 Sepolia: chain.blockTime undefined -> pollingInterval 4000 cacheTime 4000`, `1 OP Mainnet: chain.blockTime 2000 -> pollingInterval 1000 cacheTime 1000`, `1 Base: chain.blockTime 200 -> pollingInterval 500 cacheTime 100`, `1 Arbitrum One: chain.blockTime 250 -> pollingInterval 500 cacheTime 125`

## 5. Lagging nodes

**Nothing on the read side notices a node answering from an older block.** There is no minimum block, no monotonic check on answers, no comparison of heads across `fallback` transports. Where I looked: `minBlock|minimumBlock|monoton|highestSeen|latestSeen|maxSeen` in `viem/actions`, `viem/clients`, `viem/utils` (one unrelated match, a fee-history comment); the same plus `stale` in `@wagmi/core/src` and `wagmi/src` (one unrelated match, "Remove stale connection"). The one monotonic rule is the polled `watchBlockNumber` of question 4, which skips a lower head and passes nothing on to reads.

- RAN `05-lagging.mjs`: `3 getBlockNumber, then the node answers from an older block: ["200n","198n"] (handed out as it came)`, `3 the same readContract at latest, the node at 200 then at 198: answers from blocks ["200n","198n"] (no error, no mark)`

**`fallback` sends each request to the first transport and moves on only when it throws**; `rank` (off by default) re-orders the transports by a score of latency (weight 0.3) and success (0.7) of a ping, `net_listening` unless the app gives a `ping`, sampled every `pollingInterval` over the last 10 samples. It does not look at heads: a faster node ten blocks behind wins.

- SOURCE `clients/transports/fallback.ts:115`: `rank = false,`; `:277`: `: transport_.request({ method: 'net_listening' }))`; `:318`: `latencyWeight * latencyScore + stabilityWeight * stabilityScore,`
- RAN `05-lagging.mjs`: `4 fallback([stale, fresh]) reads from block "190n" | asked stale eth_call | asked fresh nothing`, `4 rank on: the methods it pinged the nodes with: ["net_listening"] | then a read went to stale and came from block "190n" (the faster node wins, ten blocks behind)`

**"header not found" is not retried by a single transport.** `buildRequest` retries 3 times with delays of 150, 300, 600 ms (or the `Retry-After` header), and only: an error with no numeric code, code -1, -32603 (internal), -32005 (limit exceeded), 429, -32007, or an HTTP status of 403, 408, 413, 429, 500, 502, 503, 504. "header not found" comes as -32000 with HTTP 200, which `shouldRetry` refuses (`if (!status) return false`), so the read throws at once. Inside a `fallback` the same error does go to the next transport, because `fallback` passes on everything but a user rejection or an execution revert.

- SOURCE `utils/buildRequest.ts:135-136`: `retryDelay = 150,` / `retryCount = 3,`; `:283`: `return ~~(1 << count) * retryDelay`; `:300-302`: `if (error.code === -1) return true // Unknown error` / `if (error.code === LimitExceededRpcError.code) return true` / `if (error.code === InternalRpcError.code) return true`; `:318`: `if (!status) return false`
- SOURCE `clients/transports/fallback.ts:166`: `if (shouldThrow_(err as Error)) throw err`; `:192`: `return fetch(i + 1)`
- RAN `05-lagging.mjs`: `1 a node answers -32000 "header not found": 1 eth_call sent in 2 ms, then it throws ContractFunctionExecutionError <- InvalidInputRpcError | details: header not found`, `2 -32603 internal error: 4 eth_call, gaps (ms) [150,300,600]`, `2 -32005 limit exceeded: 4 eth_call, gaps (ms) [150,300,600]`, `2 -32001 resource not found: 1 eth_call, gaps (ms) []`, `2 an error with no code: 4 eth_call, gaps (ms) [150,300,600]`, `4 fallback, the first node says "header not found": answer from block "200n" | eth_call to stale 1 , to fresh 1`

**Where viem does know about lagging nodes: waiting for a receipt, not reading.** `waitForTransactionReceipt` retries the transaction and block lookups 6 times with a 200 ms exponential backoff "as some RPC Providers may be slow to sync", and `getTransactionConfirmations` asks the head again when the cached one is below the receipt's block.

- SOURCE `actions/public/waitForTransactionReceipt.ts:211-212`: `retryCount = 6,` / `retryDelay = ({ count }) => ~~(1 << count) * 200, // exponential backoff`; `:384-385`: `// We need to retry as some RPC Providers may be slow to sync` / `// up mined transactions.`
- SOURCE `actions/public/getTransactionConfirmations.ts:78-79,88-90`: `// The block number can be out of date: it may come from the cache, or from` / `// a request sent before the transaction's block existed.` and `// … even when the` / `// node that gave the block number is behind the node that gave the` / `// transaction.`
- The only "header not found" in viem's source is a test of that: `src/actions/public/waitForTransactionReceipt.test.ts:1054` (under the comment `// The first lookup fails, as on a node behind the latest block.`).

**What maintainers have said.** I found no statement by a wagmi or viem maintainer about a read returning the old value after a transaction is mined because the node lags.

- Searched: the GitHub issue search of both repositories (unauthenticated REST API) for `"header not found"` (viem: one unrelated PR, #4997; wagmi: none), `stale waitForTransactionReceipt` (viem: ten results, all about leaks, listeners or version PRs), `stale useWaitForTransactionReceipt refetch` (wagmi: none); six web searches restricted to github.com on stale reads after a receipt, load-balanced RPC, `header not found`, pinning reads to one block. Both docs sites at the pinned tags for `slow to sync|lagging|out of sync|load.balanc|read.after.write|not yet (synced|indexed)|stale`: viem none; wagmi only TanStack's meaning of "stale".
- UNVERIFIED as an absence: GitHub Discussions (where both projects send questions) cannot be searched without signing in, and I did not sign in, so the discussions were reached only through web search.
- What did turn up, all about receipts:
  - viem changelog, https://github.com/wevm/viem/pull/470: "Fixed issue where `waitForTransactionReceipt` would throw immediately for RPC Providers which may be slow to sync mined transactions."
  - https://github.com/wevm/viem/issues/5161 (opened 2026-09-30, closed by jxom through PR #5179 with no written comment): "A node can already return a mined transaction, and the block that contains it, before it returns the transaction's receipt."
  - https://github.com/wevm/wagmi/discussions/2682 (2023), jxom on what to do once a receipt arrives: "Can you not use the result in a `useEffect`?"; tmm: "Mutations (e.g. `useContractWrite`, `useSendTransaction`, etc.) will continue to have callbacks". No mention of lag.
  - https://github.com/wevm/wagmi/discussions/2550 (2023, "How to use invalidate queries to refetch queries."): no maintainer reply.
  - Outside the two projects, the problem is described by users of viem: https://github.com/robotmoney/robotmoney-core/issues/1723 ("post-broadcast viem reads … are not read-after-write safe on a load-balanced RPC") and https://github.com/aurora-is-near/intents-swap-widget/pull/352 (reads pinned by hand to one block). These two are known from web-search summaries only, not read in full.

## 6. C4: does a result say its chain or block

**No.** A wagmi query result is TanStack's result plus `queryKey` (the hook adds it). It has `dataUpdatedAt`, a wall-clock time, and no chain or block field; the query's state has none either. The chain is in the key when the hook or the caller put it there; the block is in the key only when the caller passed one.

- RAN `06-result-stamps.mjs`: `1 the fields of a readContract query result: status, fetchStatus, isPending, …, data, dataUpdatedAt, error, errorUpdatedAt, …, isStale, isEnabled`, `1 of them about a chain or a block: []`, `1 the fields of the query state: data, dataUpdateCount, dataUpdatedAt, error, errorUpdateCount, errorUpdatedAt, fetchFailureCount, fetchFailureReason, fetchMeta, isInvalidated, status, fetchStatus`, `1 a readContracts result row: {"result":"100n","status":"success"} (result and status, nothing else)`
- SOURCE `wagmi@3.7.11` `src/utils/query.ts:68`: `result.queryKey = parameters.queryKey`

**What the app has to do.** For the chain: read `queryKey[1].chainId` (hooks), or pass `chainId` itself (core). For the block: ask the head itself and pass `blockNumber` to every read. That puts the number in the key, so each block is a new query: the previous blocks' entries stay in the cache until `gcTime`, and `data` is `undefined` at each change unless the app sets `placeholderData`. The number in the key is then the block asked for, which is what the answer is of.

- RAN `06-result-stamps.mjs`: `2 head "101n" : key says blockNumber "101n" | eth_call sent at 0x65 | data "101n"`, `2 queries in the cache after three heads: 3 (a new key each block; the old ones stay for gcTime)`, `2 data was undefined at each change of key: [true,true,true] (unless the app sets placeholderData)`
- The one place wagmi stamps a chain on a result is the receipt. SOURCE `@wagmi/core@3.6.9` `src/actions/waitForTransactionReceipt.ts:95`: `chainId: client.chain.id,`. RAN `07-after-tx.mjs`: `1 waitForTransactionReceipt (the action) resolved: status success , blockNumber "101n" , chainId 1`

## 7. R5 as wagmi does it

**Nothing happens to the queries when a transaction is mined.** `waitForTransactionReceipt` is a query like any other (`useWaitForTransactionReceipt` is `useQuery` of its options); neither it nor the write mutations touch another query. `@wagmi/core` holds no `QueryClient` at all, and in `wagmi/src` the only calls of `invalidateQueries`, `removeQueries`, `setQueryData` are in `useWalletClient`, `useConnectorClient` (their own key, on an address change) and `useBlock`/`useBlockNumber` (their own key, on a watched head). Search: `invalidateQueries|removeQueries|resetQueries|queryClient|QueryClient|refetch` over `wagmi/src` and `@wagmi/core/src`.

- SOURCE `wagmi@3.7.11` `src/hooks/useWaitForTransactionReceipt.ts:53`: `return useQuery(options) as any`
- RAN `07-after-tx.mjs` (five watched queries, then a receipt): `1 waitForTransactionReceipt (the action) resolved: … | queries read again: []`, `1 the query the hook runs: key ["waitForTransactionReceipt",{"chainId":1,"hash":"0xabab…"}] -> status success | queries read again: []`

**What the documentation tells the app to do:** invalidate by hand with the hook's `queryKey`. The example is a button, not a transaction; the two write guides (`write-to-contract.md`, `send-transaction.md`) show the receipt's status and contain neither `invalidat` nor `refetch`.

- DOCS https://wagmi.sh/react/guides/tanstack-query#invalidating-queries: "Maybe you want to invalidate a users' balance after some interaction. This would mark the balance as stale, and consequently refetch all rendered balance queries."

**Grouping.** There are no tags. The grouping is the key's shape: the first element is the action (`readContract`, `readContracts`, `balance`, `blockNumber`, `simulateContract`, … 36 of them in `src/query`), the second is the parameters object, and TanStack's partial key match works into that object, so an app can address "every `readContract` of this address" or "of this function", and a predicate can reach across actions. A `readContracts` query is a different prefix, with its calls in an array matched by position, so one address needs two filters or a predicate. `scopeKey` is the one field meant for the app's own grouping; it also splits the cache (question 3).

- RAN `07-after-tx.mjs`: `2 invalidateQueries({ queryKey: ['readContract'] }) reads again: [the three readContract queries]`, `2 invalidateQueries({ queryKey: ['readContract', { address: token }] }) reads again: ["readContract token.balanceOf(alice)","readContract token.totalSupply()"]`, `2 invalidateQueries({ queryKey: ['readContract', { functionName: 'balanceOf' }] }) reads again: ["readContract token.balanceOf(alice)","readContract token2.balanceOf(bob)"]`, `2 invalidateQueries(a predicate over every key that names token anywhere) reads again: [the two readContract of token and the readContracts]`, `2 invalidateQueries(no filter) reads again: [all five]`

**A read begun before the transaction can answer the refresh after it.** This is TanStack's joining rule seen through wagmi's query function: an invalidation that arrives while a query's first fetch is in flight joins that fetch (the query then holds the pre-transaction answer, marked not invalidated); one that arrives while a refetch is in flight over held data replaces it. viem is handed no abort signal either way, so the replaced request still goes to the node and its answer is dropped.

- SOURCE `@tanstack/query-core@5.108.4` `src/query.ts:720-727`: `if (this.state.data !== undefined && fetchOptions?.cancelRefetch) {` … `} else if (this.#retryer && this.#fetchPromise) {` … `return this.#fetchPromise`
- RAN `07-after-tx.mjs`: `3 first read in flight (no data yet), then invalidateQueries: 1 eth_call, shows "1n" (the answer from before the transaction) | the query now says isInvalidated false`, `3 data held, a refetch in flight, then invalidateQueries: 2 eth_call, shows "3n" (the earlier read was dropped and replaced)`

## 8. R9: identity

**An equal refetched result with bigints keeps its identity.** wagmi's `structuralSharing` is exactly TanStack's `replaceEqualDeep`, which compares leaves with `===` (true for equal bigints) and recurses into plain objects and arrays, keeping every unchanged branch. wagmi sets it explicitly on two builders only (`readContractQueryOptions`, `getContractEventsQueryOptions`, and `useInfiniteReadContracts` in the hooks); the others get the same function as TanStack's default. A `Map`, a `Date` or a class instance inside the data is not compared and breaks identity for its branch.

- SOURCE `@wagmi/core@3.6.9` `src/query/utils.ts:5-10`: `export function structuralSharing<data>(` … `return replaceEqualDeep(oldData, newData)`
- SOURCE `@tanstack/query-core@5.108.4` `src/utils.ts:393-438`: `if (a === b) {` / `return a` and `return aSize === bSize && equalItems === aSize ? a : copy`
- RAN `08-identity.mjs`: `1 an equal object with bigints: the held one is kept: true`, `1 one bigint differs: a new object, true | the untouched branch is the held one: true | the changed branch is new: true`, `1 a Map or a Date inside (not plain): held kept? false`, `2 readContract pair() (a tuple of two bigints): sets structuralSharing itself: true | equal refetch keeps the object: true | a changed answer gives a new one: true`, `2 readContracts [pair(), balanceOf]: sets structuralSharing itself: false | equal refetch keeps the object: true`, `2 getBalance: sets structuralSharing itself: false | equal refetch keeps the object: true`, `2 structuralSharing: false, equal refetch keeps the object: false`

**`hashFn` is about the key, not the data.** TanStack's own `hashKey` is `JSON.stringify`, which throws on a bigint; wagmi's `hashFn` writes a bigint as its decimal string (and sorts object keys as TanStack does). The React hooks pass it as `queryKeyHashFn` on every query. The options `@wagmi/core/query` builds do not carry it (the type omits `queryKeyHashFn`), so an app on core alone must set it on its `QueryClient`, or a key with a bigint argument or `blockNumber` throws.

- SOURCE `@wagmi/core@3.6.9` `src/query/utils.ts:21`: `if (typeof value === 'bigint') return value.toString()`; `wagmi@3.7.11` `src/utils/query.ts:66`: `queryKeyHashFn: hashFn, // for bigint support`
- DOCS https://wagmi.sh/react/guides/tanstack-query#devtools: "You will have to pass a custom `queryKeyFn` to your `QueryClient` for Devtools to correctly serialize BigInt values for display. Alternatively, You can use the `hashFn` from `@wagmi/core/query`".
- RAN `08-identity.mjs`: `3 hashFn of a key with a bigint: ["readContract",{"args":["1"],"chainId":1,"functionName":"balanceOf"}]`, `3 TanStack's own hashKey on the same key: throws TypeError: JSON.stringify cannot serialize BigInt.`, `3 readContractQueryOptions(...) has queryKeyHashFn: false`, `3 that options object (blockNumber: 5n in its key) on a plain QueryClient: throws TypeError: JSON.stringify cannot serialize BigInt.`
- A side effect: `3 the bigint 1n and the string '1' hash alike: true`.

## 9. The store on a chain or account switch

**Nothing in `@wagmi/core`'s store clears or refetches a query.** The store (zustand) holds `chainId`, `connections`, `current`, `status`. A wallet's chain change updates the connection and, with `syncConnectedChain` (default true), the store's `chainId`, if that chain is configured. That is all: the config has no reference to a `QueryClient`. In React the effect of a switch on queries is the key change of question 1 (every query hook re-renders with the new chain in its key); the queries of the old chain and of the old account stay in the cache until `gcTime`. An account switch changes a key only where the app passed the address as an argument. The exceptions are `useWalletClient` and `useConnectorClient`, which remove their own query on disconnect and invalidate it on an address change.

- SOURCE `@wagmi/core@3.6.9` `src/createConfig.ts:294-308`: `if (syncConnectedChain)` / `store.subscribe(` … `chainId: chainId ?? x.chainId,`
- SOURCE `wagmi@3.7.11` `src/hooks/useWalletClient.ts:63-68`: `// remove when account is disconnected` / `queryClient.removeQueries({ queryKey: options.queryKey })` … `// invalidate when address changes` / `queryClient.invalidateQueries({ queryKey: options.queryKey })`
- RAN `09-store-switch.mjs` (wagmi's `mock` connector, three watched queries, every query-cache event recorded): `1 the wallet switched to chain 10 : query cache events none | eth_call chain1 1 chain10 0 | queries 3`, `2 the wallet switched to account 0xbBbB… : query cache events none | queries 3`, `3 disconnected (status disconnected): query cache events none | queries 3 | the balance query still holds {"decimals":18,"symbol":"ETH","value":"111n"}`, `4 keys of the config object: ["chains","connectors","storage","getClient","state","setState","subscribe","_internal"]`
- `watchBlockNumber` of core does follow the store: with no `chainId` it stops and starts the viem watch on the new chain's client. SOURCE `src/actions/watchBlockNumber.ts:67-70`: `if (syncConnectedChain && !parameters.chainId)` / `unsubscribe = config.subscribe(` / `({ chainId }) => chainId,`

## Defaults wagmi sets on the options it builds

wagmi sets almost none; an app gets TanStack's own (`staleTime` 0, `gcTime` 5 minutes, `retry` 3 with backoff, refetch on mount, on window focus and on reconnect, no `refetchInterval`) unless it configures its `QueryClient`. wagmi makes no `QueryClient`.

- RAN `09-store-switch.mjs`, every `*QueryOptions` function of `@wagmi/core/query` called with empty options: `5 37 functions named *QueryOptions; those that set a TanStack option beside queryKey, queryFn and enabled:` / `getBlockNumberQueryOptions: gcTime=0` / `getConnectorClientQueryOptions: gcTime=0, staleTime=Infinity` / `getContractEventsQueryOptions: structuralSharing=fn` / `getWalletClientQueryOptions: gcTime=0, staleTime=Infinity` / `readContractQueryOptions: structuralSharing=fn`
- `enabled` is the other thing a builder sets: false until the required parameters are there. SOURCE `src/query/readContract.ts:41-46`, `src/query/getBalance.ts:33`: `enabled: Boolean(options.address && (options.query?.enabled ?? true)),`
- In the hooks every query also gets `queryKeyHashFn: hashFn` (question 8).
- The TanStack defaults named above are from memory of TanStack, not read here: UNVERIFIED in this group (the probe shows only that a bare `QueryClient` has empty `defaultOptions`).
- With TanStack's `retry` 3 on top of viem's transport `retryCount` 3, a read that keeps failing with a retried error would be sent up to 16 times. UNVERIFIED by a probe (the probes set `retry: false`); it follows from the two defaults.

---

## Corrections to the earlier survey

1. **"wagmi v2 removed `watch`; the guide says to write `useBlockNumber({watch})` + `invalidateQueries` by hand."** Correct, and still so in wagmi 3: the guides at the 3.6.9 tag carry the recipe, and the v2-to-v3 migration guide changes nothing about it. To add: `watch` on `useBlockNumber` only writes each head into the block-number query with `setQueryData`; and nothing ties the head that set the invalidation off to the block the refetch is answered at (the refetch goes at `latest`).
2. **"viem batches `eth_call` but, in the files read, does not dedupe it."** Correct for the default, imprecise as a statement of what viem can do. In-flight dedupe exists in `buildRequest` and viem's own actions switch it on for about twenty methods (chain id, by-hash and by-number lookups); `eth_call` is not one of them, but a caller can switch it on per call with `requestOptions: { dedupe: true }`. And "batches" should say "aggregates": two identical calls are both inside the one `aggregate3`. Concurrent `multicall` actions on a batching client are merged too, which the survey did not mention.
3. **"The stale read after a mined transaction is not documented anywhere for wagmi or viem."** Confirmed for reads, as far as could be searched (see question 5 for where; GitHub Discussions only through web search). Imprecise as worded: viem's source and changelog do acknowledge lagging nodes, but only inside `waitForTransactionReceipt` (six retries "as some RPC Providers may be slow to sync") and `getTransactionConfirmations`. No read action, and nothing in wagmi, acts on it.

## What the analogs do that no question asked about

- **Timings derived from the chain.** `pollingInterval` and `cacheTime` come from `chain.blockTime`, clamped (question 4). A chain definition carries its block time, and a pre-confirmation time that switches the default block tag to `pending`.
- **Missed heads.** `emitMissed` defaults to on only when the poll is slower than half a block, and `watchBlocks` caps the catch-up at 100 blocks so that a device waking from sleep skips to the head (`actions/public/watchBlocks.ts:140`).
- **A lower head is dropped by the poll but not by the subscription** (question 4): the two modes of one function differ in whether they are monotonic.
- **Balances inside the multicall.** With batching on, a native balance is Multicall3's `getEthBalance`, so it travels in the same `eth_call` as the contract reads of that tick and is of their block.
- **`fallback` as the retry for "the node does not have it".** A lone transport does not retry -32000, but a `fallback` passes it to the next transport, and exposes `transport.onResponse(fn)` to see which transport answered each request and how (`clients/transports/fallback.ts:148-164`, `:202`).
- **`Retry-After` is honoured** by the transport's retry, in seconds or as an HTTP date (`utils/buildRequest.ts:271-280`).
- **Per-request options on every action.** `requestOptions` reaches the transport from an action: `dedupe`, `retryCount`, `retryDelay`, `signal`, `methods` (`types/eip1193.ts:2171`). The multicall batch is keyed by the options object's identity, so calls with different options are not put in one batch.
- **`client.scope({ signal })`** (viem 2.57.9, changelog PR #5258): a client "memoized per `signal`, that does not share in-flight requests, cached values, or request batches with other Clients", and whose requests abort with the signal. wagmi's query functions do not use it (the `TODO: Support signal` in `query/readContract.ts:47`).
- **JSON-RPC batching in the http transport**, separate from the multicall batch: unrelated methods of one tick in one POST.
- **Keys nobody names.** wagmi's keys are built from the action and its parameters, like R1, with the differences found above: the chain is in the key only when someone passes it, the ABI is never in it, and `scopeKey` is the caller's way to split one key into two.
- **A multichain read in one query.** `readContracts` groups its contracts by `chainId`, sends one multicall per chain, and returns the rows in the order asked (`src/actions/readContracts.ts:44-76`); the key then lists each contract's chain.

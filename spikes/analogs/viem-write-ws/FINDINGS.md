# viem and @wagmi/core: the write side and the WebSocket transport

Group `viem-write-ws`. Researched 2026-12-02.

## Versions

| Package                           | Pinned (read and run) | Latest on npm today | Did a newer version change an answer?                                                                                                                                    |
| --------------------------------- | --------------------- | ------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `viem`                            | 2.58.6                | 2.58.8              | No. `diff -rq` of `actions/`, `utils/`, `clients/`, `nonce/` between 2.58.6 and 2.58.8: no file differs. 2.58.7 and 2.58.8 add chains and `viem/tempo` work (CHANGELOG). |
| `@wagmi/core`                     | 3.6.9                 | 3.6.10              | No. `diff -rq src/`: only `connectors/injected.ts` (async provider injection), `createConfig.ts` (one listener removal) and `version.ts` differ.                         |
| `@wagmi/connectors`               | 8.2.4 (in the app)    | 8.2.5               | No. Only `version.ts` differs.                                                                                                                                           |
| `wagmi` (React hooks, read only)  | 3.7.12                | 3.7.12              | Not in the app. Read for question 2 only.                                                                                                                                |
| `@safe-global/safe-apps-provider` | 0.18.6                | 0.18.6              | Same.                                                                                                                                                                    |
| `@safe-global/safe-apps-sdk`      | 9.1.0                 | 9.1.0               | Same.                                                                                                                                                                    |
| `isows` (the WebSocket viem uses) | 1.0.7                 |                     |                                                                                                                                                                          |

Source paths below are relative to the package root (`node_modules/viem/…`, `node_modules/@wagmi/core/src/…`), TypeScript sources as published.

## The probes

`bun install` once in this directory (its `node_modules` is ignored by the repository's `.gitignore`), then `bun run probes`: seven scripts, about five seconds, no network. `OUTPUT.txt` holds the last run. 01–06 run on a virtual clock (`@sinonjs/fake-timers` 15.5.0) against a scripted node behind viem's `custom` transport, and for the socket a stub of the `WebSocket` class. 07 is a cross-check of 06 with a real socket on 127.0.0.1.

| Probe                                 | What it runs                                                                                                   |
| ------------------------------------- | -------------------------------------------------------------------------------------------------------------- |
| `probes/01-receipt-wait.mjs`          | `waitForTransactionReceipt`: polling, replacement, dropped original, confirmations, revert, wagmi's action     |
| `probes/02-reads-after-receipt.mjs`   | a read right after the receipt, two nodes behind one URL; wagmi query options on a `QueryClient`               |
| `probes/03-write-path.mjs`            | `writeContract` / `simulateContract` in wagmi and viem: what the wallet and the node are asked, chain, account |
| `probes/04-calls-and-safe.mjs`        | EIP-5792 actions, the fallback, and the real `SafeAppProvider` over a scripted Safe Apps SDK                   |
| `probes/05-second-send.mjs`           | a second send, `nonceManager`                                                                                  |
| `probes/06-websocket.mjs`             | the `webSocket` transport: keep-alive, reconnect, silence, `onError`                                           |
| `probes/07-websocket-real-socket.mjs` | 06's reconnect findings again over a real loopback socket                                                      |

One thing about the harness that a reader should know: the probes make transports with `retryCount: 0`. viem retries a request three times when it calls the error unknown, and a plain error with code 3 (a revert) thrown by a `custom` provider is one; the `http` transport throws its own `RpcRequestError` for the same reply, which is not retried. Probe 03 section H shows the retries when they are left on.

---

## 1. W1: `waitForTransactionReceipt`

### How it polls

**It polls `eth_blockNumber` on an interval and does its lookups once per new block number. It never uses a subscription, even when the transport is a socket.**

- SOURCE `viem@2.58.6 actions/public/waitForTransactionReceipt.ts:614-622`:
  ```ts
  _unwatch = getAction(client, watchBlockNumber, 'watchBlockNumber')({
    emitMissed: true, emitOnBegin: true, poll: true, pollingInterval,
  ```
- RAN `06-websocket.mjs` I: `in 13 s over the socket: eth_subscribe=0 eth_blockNumber=4 at t=[2, 4003, 8004, 12005]`.

Defaults:

| Option             | Default                                                                                                                                                           | Evidence                                                                                                                                                                                                                                                           |
| ------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `pollingInterval`  | `client.pollingInterval`, which is `min(max(chain.blockTime / 2, 500), 4000)`: **4000 ms on mainnet**, 500 ms on Base                                             | SOURCE `clients/createClient.ts:320-326`; RAN 01 A: `client.pollingInterval=4000`, 01 I: `client.pollingInterval=500`                                                                                                                                              |
| `timeout`          | **180 000 ms** in viem; **0 (none) in wagmi's action**                                                                                                            | SOURCE `waitForTransactionReceipt.ts:214` `timeout = 180_000`; `@wagmi/core@3.6.9 src/actions/waitForTransactionReceipt.ts:50` `const { chainId, timeout = 0, ...rest } = parameters`; RAN 01 B4 (`REJECTED at t=180000`), 01 H (`STILL PENDING after 3600000 ms`) |
| `retryCount`       | 6, and it applies to two inner lookups only: `eth_getTransactionByHash` when the transaction is not found, and `eth_getBlockByNumber` when the block is not found | SOURCE `:211`, `:388-407`, `:537-554`                                                                                                                                                                                                                              |
| `retryDelay`       | `200 ms × 2^count`: 200, 400, 800, 1600, 3200, 6400 (12.6 s in all)                                                                                               | SOURCE `:212`; RAN 01 C1: requests at `t=0, 200, 600, 1400, 3000, 6200, 12600`                                                                                                                                                                                     |
| `confirmations`    | 1                                                                                                                                                                 | SOURCE `:208`                                                                                                                                                                                                                                                      |
| `checkReplacement` | `client.chain?.supportsTransactionReplacementDetection ?? true`                                                                                                   | SOURCE `:206-207`                                                                                                                                                                                                                                                  |

What one wait costs while the transaction is pending (RAN 01 A, mainnet, mined two blocks later): one `eth_getTransactionReceipt` at once, then `eth_blockNumber` every 4 s, and per new block one `eth_getTransactionReceipt` and one **`eth_getBlockByNumber(n, true)`**, the whole block with its transactions, which is the replacement scan. `eth_getTransactionByHash` is asked once and the answer kept for the rest of the wait.

```
t=     0 eth_getTransactionReceipt(0xaaaaaa…)
t=     0 eth_blockNumber()
t=     0 eth_getTransactionByHash(0xaaaaaa…)
t=     0 eth_getTransactionReceipt(0xaaaaaa…)
t=     0 eth_getBlockByNumber(0x64, true)
t=  4000 eth_blockNumber()
…
t= 12000 eth_getTransactionReceipt(0xaaaaaa…)
t= 12000 eth_getBlockByNumber(0x65, true)
…
RESOLVED at t=24000: receipt.transactionHash=0xaaaa status=success blockNumber=102
```

Concurrent waits for one hash with the same options share one poll (SOURCE `:236-254`, the `observerId`; `utils/observe.ts:68`). A `signal` aborts the wait (SOURCE `:137-140`).

### How a replacement is detected and named

Detection: in each new block, a transaction with the same sender, a different hash, and the same replacement key, which is the nonce unless the chain defines its own.

- SOURCE `:558-565`:
  ```ts
  isAddressEqual(candidate.from, replaced.from) &&
  candidate.hash !== replaced.hash &&
  getReplacementKey(candidate) === replacedKey,
  ```

Naming, SOURCE `:659-674` (`getReplacementReason`):

| Reason      | Rule                                                                         |
| ----------- | ---------------------------------------------------------------------------- |
| `repriced`  | same `to`, `value` and `input`                                               |
| `cancelled` | otherwise, `replacement.from === replacement.to && replacement.value === 0n` |
| `replaced`  | anything else                                                                |

`onReplaced` gets `{ reason, replacedTransaction, transaction, transactionReceipt }`, and the promise then **resolves with the replacement's receipt**, whatever the reason.

- RAN 01 B1: `onReplaced … reason=repriced replacedTransaction.hash=0xaaaa transaction.hash=0xbbbb transactionReceipt.status=success keys=[reason,replacedTransaction,transaction,transactionReceipt]` then `RESOLVED … receipt.transactionHash=0xbbbb status=success`.
- RAN 01 B2 (a wallet's cancel, a 0-value transfer to oneself): `reason=cancelled`, then `RESOLVED at t=24000: receipt.transactionHash=0xbbbb status=success blockNumber=102`.
- RAN 01 B3: `reason=replaced`.

So **a cancellation resolves the promise with a receipt whose `status` is `success`**. Code that awaits the promise and reads `receipt.status` takes a cancelled transaction for a successful one; only `onReplaced` says otherwise. A revert is the other way round: viem resolves with `status=reverted` (RAN 01 G1), wagmi's action throws (below).

With `checkReplacement: false` a repriced transaction is never found: RAN 01 B4 `REJECTED at t=180000: WaitForTransactionReceiptTimeoutError`.

### The node dropped the original before the first read

The earlier survey's sentence is viem's own doc comment on an **optional parameter**, `replacement`, and is true only when the app passes it.

- SOURCE `:102-106`:
  ```
  A node can drop a replaced transaction before the wait first reads it, and
  `hash` alone does not identify its sender and nonce. With them, the wait
  looks up the transaction in its nonce slot (`eth_getTransactionBySenderAndNonce`).
  ```
  and the next two lines: "Without that method, it scans each block from the one it starts on, which misses a replacement mined earlier."

The parameter is `replacement: { from, nonce, to?, value?, input? }` (SOURCE `:112-125`), added in the release the CHANGELOG lists under #5284. What happens in each case:

| The app passes            | Node has `eth_getTransactionBySenderAndNonce` | Replacement mined                          | Result                                                                                                                                     | Evidence                                                                                                                                                                           |
| ------------------------- | --------------------------------------------- | ------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| only `hash` (the default) | either                                        | before or after the wait starts            | **No scan at all. Never resolves**: 7 `eth_getTransactionByHash` per block (the retries), then the timeout (180 s in viem, never in wagmi) | RAN 01 C1: `REJECTED at t=180000 … requests: {"eth_getTransactionReceipt":1,"eth_blockNumber":45,"eth_getTransactionByHash":103}`; 01 H; SOURCE `:438-446` `if (!replaced) return` |
| `replacement`             | yes                                           | earlier                                    | found in the nonce slot at once                                                                                                            | RAN 01 D1: `eth_getTransactionBySenderAndNonce(0x000000…, 0x7)` … `RESOLVED at t=0 … blockNumber=98`                                                                               |
| `replacement`             | no (answers -32601)                           | earlier                                    | **missed**: scans blocks from the start block on, times out                                                                                | RAN 01 E1: `REJECTED at t=180000` with `"eth_getBlockByNumber":15`                                                                                                                 |
| `replacement`             | no                                            | later                                      | found by the block scan                                                                                                                    | RAN 01 E2: `RESOLVED at t=12000 … 0xbbbb`                                                                                                                                          |
| `replacement`             | yes                                           | never (the wallet gave the transaction up) | timeout                                                                                                                                    | RAN 01 E3                                                                                                                                                                          |

So the earlier claim understates the default: with only a hash, a transaction the node no longer knows is not matched to any replacement, earlier or later. To use `replacement` the app needs the sender and the nonce, and with a browser wallet it has neither from `eth_sendTransaction` (viem sends no nonce, question 5): it would read `eth_getTransactionByHash` right after sending, which is the read that can already come back empty, or the account's pending nonce before sending.

Which nodes serve the method: reth and Besu do (SOURCE, `main` today: `paradigmxyz/reth crates/rpc/rpc-eth-api/src/core.rs` `#[method(name = "getTransactionBySenderAndNonce")]`; `hyperledger/besu …/jsonrpc/RpcMethod.java` `ETH_GET_TRANSACTION_BY_SENDER_AND_NONCE`). go-ethereum's `internal/ethapi/api.go` at `master` has no such method (searched for `BySenderAndNonce`, no match). Erigon and Nethermind: one file each searched (`rpc/jsonrpc/eth_api.go`, `IEthRpcModule.cs`), no match, which is not a search of the whole client. Whether the app's own RPC serves it: UNVERIFIED (the brief forbids calling the `.env` endpoints).

### Three ways the wait goes wrong that no question asked about

1. **It rejects a healthy pending transaction when the node cannot return the block it just announced.** The replacement scan fetches the block by number, retries for 12.6 s, and a `BlockNotFoundError` after that rejects the whole wait. SOURCE `:605-606` `} catch (err_) { done(() => emit.reject(err_))`. RAN 01 J (the node serving blocks is two behind the one serving the head): `REJECTED at t=12600: BlockNotFoundError: Block at number "100" could not be found.` An app that sends again on a rejected wait sends twice.
2. **Blocks that arrive while a scan is in flight are dropped, except the newest.** SOURCE `:629-634` keeps one `latest`. RAN 01 I (Base, 200 ms blocks polled every 500 ms, a node that takes 600 ms to return a block): blocks scanned were `0x64, 0x66, 0x69, 0x6b…`, the replacement mined in block 103 was skipped: `STILL PENDING after 20000 ms`. On mainnet this needs a node slower than a block, so it is a fast-chain problem.
3. wagmi's action has no timeout by default, so every "never resolves" above is literal there.

### Does it resolve with a receipt whose block the same node cannot yet serve reads at?

**Yes. Nothing compares the receipt's block with what the node can read.** The first lookup resolves before any block number is known.

- SOURCE `:298-311`: `receipt = await …getTransactionReceipt…({ hash })` then `if (receipt && confirmations <= 1) { … emit.resolve(receipt)`.
- RAN 02 B: `requests the wait made: ["eth_getTransactionReceipt"]` / `resolved with blockNumber=101; balanceOf right after = 100 (node B at block 100)`.

### What `confirmations` does

It delays the resolve until `head - receipt.blockNumber + 1 >= confirmations`, then **fetches the receipt again** before resolving; if the receipt is gone (a reorg) it starts over.

- SOURCE `:330-335` and `:337-357` ("A reorg can remove a receipt or change its execution outcome, so it is refreshed once it has enough confirmations").
- RAN 01 F (`confirmations: 3`, mined in 101): receipt seen at `t=12000`, re-fetched and `RESOLVED at t=36000`, when the head is 103.

It counts blocks on the node the poll reaches. It is a wait for depth, not a statement about what a later read will see.

### What wagmi's action adds

`@wagmi/core`'s `waitForTransactionReceipt` calls viem's on `config.getClient({ chainId })`, the app's public transport (SOURCE `src/actions/waitForTransactionReceipt.ts:52`), sets `timeout = 0`, adds `chainId` to the receipt, and **throws when the receipt is `reverted`**, after replaying the transaction as an `eth_call` to get a reason.

- SOURCE `:60-61` `if (receipt.status === 'reverted') { throw await withTimeout(`.
- RAN 01 G2: `eth_call was made with block parameter {"blockHash":"0xbb…65"}` (the mined block's end state, not the state the transaction ran on) / `REJECTED at t=12000: CallExecutionError: Execution reverted with reason: Too low.`
- RAN 01 G3 (the replay does not revert): `REJECTED at t=12000: Error: unknown reason`.

### By hand, on wagmi + viem, to get W1

- Treat `onReplaced` as part of the result: follow `repriced` to the new hash, and turn `cancelled` and `replaced` into outcomes of their own, since the promise resolves "success" for all three.
- Pass `replacement: { from, nonce, … }`, which means learning the nonce, and still handle a node without the method.
- A timeout of its own on wagmi's action, and a decision for "timed out": the transaction may still be mined.
- Tell `BlockNotFoundError` (and any other lookup failure that rejects the wait) from a failed transaction, and wait again with the same hash instead of sending again.
- Keep the hash, so that a run after a failed wait resumes the wait (question 5).

---

## 2. W2: reads after the receipt

**Neither viem nor wagmi does anything after a receipt to make later reads see its block.** No minimum block, no cache clear, no invalidation.

- Absence, SOURCE: searched `viem/actions`, `viem/clients`, `viem/utils` and `@wagmi/core/src` for `minBlock|minimumBlock|blockFloor|highestBlock|lastSeenBlock|minBlockNumber` (case-insensitive): no match. `getBlockNumberCache` (`actions/public/getBlockNumber.ts:27`) is defined and has no caller in `actions/`, `utils/`, `clients/`, `experimental/` or `index.ts`. A read with no block names `latest`: `actions/public/call.ts:188` `blockTag = client.experimental_blockTag ?? 'latest'`.
- RAN 02 A (receipt from a node at block 101; `eth_call` answered by a node at 100 until 3 s later):
  ```
  before sending: balanceOf = 100
  receipt resolved at t=12000: status=success blockNumber=101
  read right after: balanceOf = 100 (the transaction moved it to 40)
    that eth_call's block parameter: "latest"; served by node B at block 100
    requests between the receipt and the read: ["eth_call"]
  read pinned by hand to receipt.blockNumber, same moment: ContractFunctionExecutionError: Missing or invalid parameters.
    details: header not found; eth_call requests made for it: 1
  read at t=15001, once node B has the block: balanceOf = 40
  ```
  So the app gets the old balance, with nothing to say it is old. Pinning the read to `receipt.blockNumber` by hand turns the stale answer into an error ("header not found", code -32000), which viem does not retry (`utils/buildRequest.ts:296-318`: a JSON-RPC code outside the listed ones with no HTTP status is not retried).
- RAN 02 C: wagmi's `waitForTransactionReceipt` then `readContract`: `balanceOf = 100 (block parameter "latest"; node B at block 100, as a multicall)`. (wagmi's client batches reads into Multicall3 by default: `src/createConfig.ts:185` `batch: properties.batch ?? { multicall: true }`.)
- RAN 02 E: `receipt.blockNumber=101; getBlockNumber()=101, answered from the cache the wait's own poll filled: true`. The block-number cache is not cleared, it is simply refilled by the wait's poll; no read depends on it.

**wagmi's receipt query invalidates no query.**

- Absence, SOURCE: `invalidateQueries|removeQueries|resetQueries` in `@wagmi/core@3.6.9 src/`: no match outside tests. In `wagmi@3.7.12 src/`: only `hooks/useConnectorClient.ts:64-68` and `hooks/useWalletClient.ts:64-68`, for the connector client's own query when the address changes. `hooks/useWaitForTransactionReceipt.ts` is `useQuery(waitForTransactionReceiptQueryOptions(…))` and nothing else; `query/waitForTransactionReceipt.ts` has a `queryFn` and a `queryKey`.
- RAN 02 D, a mounted balance query beside the receipt query on one `QueryClient`:
  ```
  balance query, mounted: data=100 eth_call requests so far=1
  receipt query resolved at t=12010: blockNumber=101
  balance query after it: data=100 isInvalidated=false fetchStatus=idle eth_call requests so far=1
  the app invalidates the balance query by hand at t=12011: data=100 isInvalidated=false (node B at block 100, as a multicall, block parameter "latest")
  20 s later, nothing else asked: data=100 eth_call requests so far=2
  ```
  The last two lines are the trap: the app invalidates by hand, the refetch is answered by the node that is behind, and the old figure is now stored as fresh, until something else refetches.

### By hand, to get W2

- A floor: remember the mined block, and either name it in the reads that follow and retry "header not found", or re-read until the answer comes from a block at or after it. Neither library has a place to put the floor, so every read the app cares about has to take part.
- Invalidate the queries the transaction changed (the app's own list), after the floor is reached, not at the receipt.
- A promise for "the reads that followed have landed": wagmi's mutation and receipt query give none.
- Nothing waits for reads to reach the last transaction's block before the next send either; it is the same floor, applied before `simulateContract`.

---

## 3. `writeContract` / `sendTransaction`: simulation, chain, account

### Is anything simulated before the wallet is asked?

**No, for a wallet's account. The earlier claim is right.** wagmi 3's `writeContract` gets the connector's client and calls viem's `writeContract`, which encodes the call and calls `sendTransaction`, which for a `json-rpc` account asks the wallet `eth_chainId` and then `eth_sendTransaction`. No `eth_call`, no `eth_estimateGas`, no nonce, no gas.

- SOURCE `@wagmi/core@3.6.9 src/actions/writeContract.ts:109-115`: `const action = getAction(client, viem_writeContract, 'writeContract')` / `const hash = await action({ …, assertChainId: !!chainId, chain })`. `src/actions/sendTransaction.ts:85-92` is the same with `gas: rest.gas ?? undefined`: no estimate.
- SOURCE `viem@2.58.6 actions/wallet/sendTransaction.ts:229-278`: the `json-rpc` branch is `getChainId`, `assertCurrentChain`, `formatTransactionRequest`, `client.request({ method, params: [request] }, { retryCount: 0 })`.
- RAN 03 A (a call that would revert): `writeContract(config, call): returned 0xaaaaaa…` / `asked of the wallet: eth_chainId()  eth_sendTransaction({data:0xa9059c…,from:0x000000…,to:0x000000…})` / `asked of the public node (chain 1): none`.
- RAN 03 F: viem's `walletClient.writeContract` alone, the same.

For a **local account** (a private key) viem does prepare the request, and a revert stops it at the gas estimate: RAN 03 G `threw ContractFunctionExecutionError … [cause: … EstimateGasExecutionError]`, node asked `eth_fillTransaction, eth_getTransactionCount, eth_getBlockByNumber, eth_maxPriorityFeePerGas, eth_estimateGas`. A browser app does not sign with local accounts.

### What `simulateContract` + `writeContract(request)` pass through

`simulateContract` is one `eth_call` at `latest` on the public client, with `from` set and `batch: false` (SOURCE `viem actions/public/simulateContract.ts:276-292`). Its `request` is the arguments back, plus the account: `{ abi (only the called function), address, args, dataSuffix, functionName, account, …the caller's own extras }`. wagmi adds `chainId`, which is the **parameter the app passed, not the chain simulated on** (SOURCE `@wagmi/core src/actions/simulateContract.ts:151` `request: { ...request, chainId },`).

- RAN 03 C: `request keys: abi, address, args, dataSuffix, functionName, account, chainId` / `request.account={"address":"0x…A11cE","type":"json-rpc"} request.chainId=undefined request.gas=undefined request.nonce=undefined` / `the wallet was sent: {"data":"0xa9059cbb…","from":"0x…A11cE","to":"0x…c0de0"}`.

No gas, no nonce, no block, and nothing of the simulation's result binds the write: the wallet builds and simulates the transaction itself, against whatever it reads.

### How the chain is checked

- viem: `assertCurrentChain` compares the wallet's `eth_chainId` with the client's (or the passed) chain and throws `ChainMismatchError`; on by default (`assertChainId = true`, `sendTransaction.ts:169`). SOURCE `utils/chain/assertCurrentChain.ts:24-26`. RAN 03 F: `walletClient of chain 10 while the wallet is on chain 1: threw … [cause: TransactionExecutionError < ChainMismatchError]`, wallet asked only `eth_chainId()`.
- wagmi turns the check **off unless the call names a `chainId`**: `getConnectorClient(config, { …, assertChainId: false, … })` (`writeContract.ts:97-102`) and `assertChainId: !!chainId` (`:113`). RAN 03 D (the wallet moved to chain 10 after the app connected on chain 1):
  ```
  writeContract(config, call) with no chainId: returned 0xaaaaaa…
    chainId in what the wallet was sent: undefined
  writeContract(config, { …call, chainId: 1 }): threw ContractFunctionExecutionError: The current chain of the wallet (id: 10) does not match the target chain for the transaction (id: 1 – Ethereum). [cause: TransactionExecutionError < ChainMismatchError]
    asked of the wallet: eth_chainId()
  simulate with no chainId on chain 1, wallet moves to 10, writeContract(config, request): returned 0xaaaaaa…
  simulate with chainId: 1, wallet moves to 10, writeContract(config, request): threw … ChainMismatchError
  wallet already on 10: simulateContract(config, call) with no chainId: returned a result
    asked of the public node (chain 10): eth_call(…, latest)
  ```
- **No switch.** Absence, SOURCE: `switchChain` in `@wagmi/core/src/actions/*.ts` other than `switchChain.ts` itself: no match. RAN 03 D: the wallet is never asked `wallet_switchEthereumChain`.
- The transaction request the wallet gets carries no `chainId` either (RAN 03 D, `undefined`), so nothing but the app's own `chainId` argument ties a send to a chain.

### Is the account pinned between simulate and send?

**In wagmi, yes, as a side effect of passing `request` on; in viem alone, no.** `request.account` is the simulated account, and `getConnectorClient` refuses an account the connector no longer has.

- SOURCE `@wagmi/core src/actions/getConnectorClient.ts:134-143`: `if (parameters.account && !connection.accounts.some(…)) throw new ConnectorAccountNotFoundError({`.
- RAN 03 E: `writeContract(config, request): threw ConnectorAccountNotFoundError: Account "0x…A11cE" not found for connector "Fake wallet".` / `asked of the wallet: none`; and without the simulation's request: `writeContract(config, call) with no account, after the move: returned 0xaaaaaa…` / `from in what the wallet was sent: 0x…0B0b`.

It is a check at the moment of the send, once. Nothing holds the account for a wait or a sequence.

### By hand, for what our `sendChecked` and W4's pinned signer describe

- Always simulate first, and pass `chainId` to **both** `simulateContract` and `writeContract`; without it there is no chain check at all.
- Pass the simulation's `request` (or the account) to the write, so a changed account fails instead of sending from the new one.
- Decode the simulation's revert for the user before the wallet opens.
- Gas headroom, if wanted: `writeContract` sends no gas.
- Watch for account and chain changes for the length of a multi-step piece of work; the libraries check only at each send.

---

## 4. W3: requests that are not hashes

### EIP-5792 in viem and wagmi

| Action               | What it does                                                                                                                                                     | What the app gets                                                   |
| -------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------- |
| `sendCalls`          | one `wallet_sendCalls` with `{ atomicRequired: forceAtomic (default false), calls, capabilities, chainId, from, id, version: '2.0.0' }`, no retry                | `{ id }` (plus `capabilities` if the wallet returns them). RAN 04 A |
| `getCallsStatus`     | `wallet_getCallsStatus`; maps the code                                                                                                                           | `{ status, statusCode, atomic, chainId, receipts, version }`        |
| `waitForCallsStatus` | polls `getCallsStatus` on its own interval (`client.pollingInterval`, not blocks) until `statusCode === 200 \|\| statusCode >= 300`; **timeout 60 s by default** | the same object, or `WaitForCallsStatusTimeoutError`                |
| `showCallsStatus`    | `wallet_showCallsStatus`                                                                                                                                         | nothing                                                             |

- SOURCE `viem actions/wallet/sendCalls.ts:155-173`; `getCallsStatus.ts:117-124` (`>= 100 && < 200` is `'pending'`, `>= 200 && < 300` is `'success'`, `>= 300 && < 700` is `'failure'`); `waitForCallsStatus.ts:112-116` (`status = ({ statusCode }) => statusCode === 200 || statusCode >= 300`, `timeout = 60_000`). The doc comment at `waitForCallsStatus.ts:46` says the default is `status >= 200`; the code is as quoted.
- RAN 04 B:
  ```
  wallet answers 200: resolved at t=24000; status=success statusCode=200 …
  wallet answers 400: resolved at t=24000; status=failure statusCode=400 …
  wallet answers 500: resolved at t=24000; status=failure statusCode=500 …
  wallet answers 600: resolved at t=24000; status=failure statusCode=600 … receipts=2 …; receipt statuses=[success,reverted]
  wallet answers 100 for good, defaults: rejected at t=60000: WaitForCallsStatusTimeoutError …
  wallet answers 600, throwOnFailure: true: rejected at t=3000: BundleFailedError: Call bundle failed with status: 600; polls=5
  ```
  (`throwOnFailure` asks four more times, 3 s, before it throws: it throws inside the retry.)
- wagmi's `sendCalls`, `getCallsStatus`, `waitForCallsStatus`, `showCallsStatus` are these on the connector's client (SOURCE `@wagmi/core src/actions/getCallsStatus.ts`, `waitForCallsStatus.ts`: `getConnectorClient(config, { connector })`), so the 60 s default is wagmi's too.

### The fallback for a wallet without `wallet_sendCalls`

Off by default: `sendCalls` throws (RAN 04 C: `rejected at t=0: TransactionExecutionError: The method "wallet_sendCalls" does not exist / is not available. [cause: MethodNotFoundRpcError …]`). With `experimental_fallback: true`:

- It sends each call as its own `eth_sendTransaction`, one after another, **32 ms apart, without waiting for any to be mined**. SOURCE `sendCalls.ts:233-258`. RAN 04 C: `requests the wallet got: t=0 wallet_sendCalls  t=0 eth_chainId  t=0 eth_sendTransaction  t=32 eth_chainId  t=32 eth_sendTransaction`.
- **A call the user rejects does not stop the ones after it.** SOURCE `:247-250` (`results.push({ reason, status: 'rejected' })`, the loop goes on). RAN 04 C: `the user REJECTS call #1 (approve): resolved at t=64` with the second `eth_sendTransaction` at `t=32`. Only when every call is rejected does it throw (`:260`).
- The id it makes up is the hashes, then the chain id in 32 bytes, then a magic word. SOURCE `:266-272` and `:27-31` (`fallbackMagicIdentifier = '0x5792…5792'`, a rejected call's place is 32 zero bytes). RAN 04 C: `the id it made up: 4 words of 32 bytes: hash 0101… | hash 0202… | chainId=1 | MAGIC(5792…)`; with the rejection: `ZERO | hash 0202… | chainId=1 | MAGIC(5792…)`.
- `getCallsStatus` recognises the magic word and reads each hash's receipt through the wallet's own transport: any receipt missing is 100, all `0x1` is 200, all `0x0` is 500, anything else is 600; `atomic: false`. SOURCE `getCallsStatus.ts:68-102`. RAN 04 C: `once #1 succeeded and #2 reverted: status=failure statusCode=600 … receipt statuses=[success,reverted]`; after the rejection: `statusCode=600 … receipts=1 … receipt statuses=[success]` (the rejected call has no receipt, and the list no longer lines up with the calls).
- It reads receipts by the first hash only. A call repriced in the wallet stays at 100 until the timeout: RAN 04 C `call #1 is repriced in the wallet …, waitForCallsStatus: rejected at t=60064: WaitForCallsStatusTimeoutError`.
- `forceAtomic: true` with the fallback throws before sending anything: `AtomicityNotSupportedError`, `eth_sendTransaction requests=0`.

### A Safe

`@wagmi/connectors`'s `safe` connector hands out a `SafeAppProvider` (SOURCE `@wagmi/connectors@8.2.4 src/safe.ts:126` `provider_ = new SafeAppProvider(safe, sdk)`) and defines no `getClient` (searched `safe.ts` for `getClient`: 0 matches), so wagmi's connector client is `custom(provider)` with `retryCount: 0`.

**`eth_sendTransaction` on a Safe returns the `safeTxHash`.**

- SOURCE `@safe-global/safe-apps-provider@0.18.6 dist/provider.js:76-94`: `const resp = await this.sdk.txs.send({ txs: [tx], params: { safeTxGas: tx.gas } });` … `return resp.safeTxHash;`. The SDK's type: `safe-apps-sdk@9.1.0 dist/types/types/sdk.d.ts:50-52` `SendTransactionsResponse = { safeTxHash: string }`.
- RAN 04 D (the real provider over a scripted SDK): `walletClient.sendTransaction returned 0x5a5a5a5a…; it is the safeTxHash: true` / `the SDK was asked: txs.send({"txs":[{"data":"0x095ea7b3","from":"0x…5afE00","to":"0x…c0de0","value":"0"}],"params":{}})`.

**What `waitForTransactionReceipt` does with it depends on which client waits.**

- On the app's public client, which is what wagmi's action and hook use (`src/actions/waitForTransactionReceipt.ts:52` `config.getClient({ chainId })`): the node has never heard of the hash. It is question 1's "only `hash`, unknown to the node" case. RAN 04 E: `the Safe transaction is executed at t=60000 in block 105; the wait: rejected at t=180000: WaitForTransactionReceiptTimeoutError` with `"eth_getTransactionByHash":103`. Through wagmi's action it never ends.
- On a client over the Safe's provider (`getConnectorClient`, then viem's action by hand): the provider translates. For `eth_getTransactionReceipt` and `eth_getTransactionByHash` it asks the Safe service for the transaction by `safeTxHash`, swaps in the executing transaction's hash once there is one, and **writes the requested hash back into the answer**. SOURCE `provider.js:128-141`: `const resp = await this.sdk.txs.getBySafeTxHash(txHash); txHash = resp.txHash || txHash;` … `tx.transactionHash = params[0];`. RAN 04 F: `the wait: resolved at t=60000` / `receipt.transactionHash is the safeTxHash: true; is the executing transaction's hash: false; blockNumber=105 from=0x000000… status=success logs=1 onReplaced calls=0`.

  So the app gets the executing transaction's receipt under the Safe's hash: `status` is the outer transaction's. The probe put a log in that receipt standing for the Safe's own "the inner call failed" event, and viem hands the receipt back as it is. That a Safe can execute with the outer transaction successful and the inner call failed is from memory of `Safe.sol` (`ExecutionFailure`), UNVERIFIED here: the contract is not in `node_modules`. Nothing in viem, `@wagmi/core` or `@wagmi/connectors` reads Safe events (searched `actions/`, `utils/`, both `src/` for `ExecutionSuccess|ExecutionFailure|safeTxHash`: no match).

**The same Safe through EIP-5792** (the provider implements it, `provider.js:159-237`): `wallet_sendCalls` returns `{ id: safeTxHash }`; `wallet_getCallsStatus` maps the Safe service's `txStatus`, 100 for `AWAITING_CONFIRMATIONS` and `AWAITING_EXECUTION`, 200 `SUCCESS`, 400 `CANCELLED`, 500 `FAILED`, never 600 (a Safe batch is one `multiSend`, atomic); the receipts are one copy of the executing transaction's receipt per call, with `status` taken from `txStatus`. So here success is the Safe service's verdict, not the outer receipt's.

- RAN 04 G:
  ```
  sendCalls returned {"id":"0x5a5a5a5a…"}; the id is the safeTxHash: true
  getCallsStatus while the owners sign: status=pending statusCode=100 atomic=false receipts=0 version=1.0
  waitForCallsStatus with defaults (executed at t=60000): rejected at t=60000: WaitForCallsStatusTimeoutError …
  Safe says SUCCESS: getCallsStatus status=success statusCode=200 … receipts=2 …; receipt statuses=[success,success] hashes=[0xeeee,0xeeee]
  Safe says FAILED: getCallsStatus status=failure statusCode=500 … receipt statuses=[reverted,reverted] hashes=[0xeeee,0xeeee]
  Safe says CANCELLED: getCallsStatus status=failure statusCode=400 … receipts=0
  showCallsStatus on a Safe: rejected at t=0: UnknownRpcError …
  sendCalls with the Safe's address in lower case: rejected at t=1: TransactionExecutionError: An unknown RPC error occurred.
  ```
  `atomic=false` although the provider's capabilities say `atomicBatch: supported` (it does not return `atomic`, viem defaults it to `false`); the 60 s default ends the wait while the owners are still signing; `from` is compared by string, so a lower-case address is "Invalid from address" (`provider.js:164`).

### By hand, to get W3

- Know that the account is a Safe (or any wallet that answers with a request id) before sending, and not treat what `eth_sendTransaction` returned as a transaction hash.
- Wait on the right thing: either poll through the connector's client (so the Safe provider translates) with a timeout that suits people signing, or use 5792 with `timeout` raised far above 60 s; wagmi's own `waitForTransactionReceipt` on the returned value is a hang.
- Find the executing transaction (the receipt hides its hash behind the `safeTxHash`) and judge the inner outcome: from the Safe's logs, or trust `wallet_getCallsStatus`, which is the Safe service's word.
- Keep the request id for a wait that outlives the default timeouts.

---

## 5. A second send after a failed wait; `nonceManager`

**Nothing in viem or wagmi stops it.** There is no record of what was sent, and no idempotency key.

- For a wallet's account viem sends no nonce and reads nothing first; two calls are two wallet prompts and two transactions. SOURCE `sendTransaction.ts:229-278` (the request is formatted from the caller's fields; `nonce` is only what the caller passed). RAN 05 A: `the wallet was asked to send 2 times; nonce in the requests: undefined, undefined; keys: from,to,value` / `hashes returned: 0x0101, 0x0202`.
- wagmi's actions are stateless functions over viem's (question 3); its React `useWriteContract` is a TanStack mutation (`wagmi@3.7.12 src/hooks/useWriteContract.ts:58` `const mutation = useMutation(options)`) with no dedupe of its own (searched that file and `useSendTransaction.ts` for `onSuccess|onSettled`: no match).

**`nonceManager` applies to local accounts only, and what it guarantees is the opposite of "never twice".** It hands out a distinct, increasing nonce to every send of one account on one chain, also when several are made at once and when the node's pending count has not caught up.

- SOURCE `utils/nonceManager.ts:74-85` (`consume`: `this.increment(…)` before the nonce is awaited), `:99-101` (`if (previousNonce !== undefined && nonce <= previousNonce) return previousNonce + 1`), `:133-141` (the source is `eth_getTransactionCount(address, 'pending')`). It is used only on the local-account path: `sendTransaction.ts:321-348`, `prepareTransactionRequest.ts:369-380`.
- RAN 05 C: `node's pending count stays at 7: nonces sent=7, 8; distinct transactions=2` / `three more at once: nonces sent=7, 8, 9, 10, 11; eth_getTransactionCount requests in all=3` / after a send the node refused: `the next send: nonce=7 (the refused one's nonce was given back)`.
- Its own doc comment warns about the give-back, SOURCE `:25-27`: "A failed send does not prove the nonce is unused: the node may have accepted the transaction before the request failed (e.g. a timeout)."
- Without it, a local account reads the pending nonce per send (RAN 05 B: `7, 8` when the node counts the first; `7, 7 … distinct transactions=1` when it does not, which is an accidental dedupe, not a guarantee).
- The one tool for "the same transaction again" is the caller's: `nonce: 7` twice gives one transaction (RAN 05 D). With a browser wallet the app does not know the nonce.

### By hand

Keep, per piece of work, what was sent (the hash or the request id), and on a retry resume the wait for it instead of calling `writeContract` again. Decide what "the wait failed" means first: a timeout, a `BlockNotFoundError` and a lost connection are not failed transactions.

---

## 6. S1: the WebSocket transport

SOURCE for all of this: `viem@2.58.6 utils/rpc/socket.ts`, `utils/rpc/webSocket.ts`, `clients/transports/webSocket.ts`. `@wagmi/core` re-exports viem's transport unchanged (`src/exports/index.ts:585` `export { custom, http, webSocket } from 'viem'`).

### `keepAlive`

On by default, every 30 s (`socket.ts:113-114` `interval: keepAliveInterval = 30_000`, `:238` `setInterval(() => socket.ping?.(), keepAliveInterval)`). What is sent is a JSON-RPC request, not a WebSocket ping frame: `utils/rpc/webSocket.ts:83-89` `{ jsonrpc: '2.0', id: null, method: 'net_version', params: [] }`. **Nobody waits for the answer**: the reply's id is `null`, no request is registered under it (`socket.ts:219-226`), and no timer is set. If the socket is already closed when the ping fires, the error goes to every subscription's `onError` and a reconnect is asked for (SOURCE `webSocket.ts:73-81`, `:90-92`).

- RAN 06 A: `server t= 30001 received net_version id=null` / `server t= 60001 received net_version id=null`.
- RAN 06 F: `keepAlive: { interval: 5_000 }` gives `pings in the first 12 s: t=5001, t=10001`.

### `reconnect`

On by default: **5 attempts, 2 s after each failure, a fixed delay** (`socket.ts:115-116` `const { attempts = 5, delay = 2_000 }`; `:154-172` `setTimeout(async () => { … await setup() … }, delay)`). The count is of consecutive failures: an open resets it (`:215-218` `onOpen() { error = undefined; reconnectCount = 0 }`). After the fifth failure it gives up for good: requests and subscriptions are cleared, the keep-alive stops, the client is removed from viem's cache (`:176-188`). Each failed attempt is logged with `console.error` (`:165-166`).

- RAN 06 D (the node closes the connection at t=40 s and refuses until t=70 s):
  ```
  server t= 40000 server drops the connection (close)
  server t= 42000 connection attempt #2
  server t= 44001 connection attempt #3
  server t= 46002 connection attempt #4
  server t= 48003 connection attempt #5
  server t= 50004 connection attempt #6
  server t= 70000 node accepts connections again
  connection attempts between t=70 s and t=600 s: 0; keep-alive pings in that time: 0
  blocks delivered after t=40 s: 0 of 47 mined
  ```
- RAN 06 F: `reconnect: { attempts: 2, delay: 500 }` gives attempts at `t=12500, t=13001`.
- RAN 07 B (real socket): after the node went away for good and came back on the same port, `upgrades it saw=0; blocks delivered since=0`.

### Subscriptions across a reconnect

**Re-established, by viem, on a reconnect that succeeds.** The client keeps each `eth_subscribe` request's body and sends it again on the new socket; the subscriber's callbacks are moved to the new subscription id (`socket.ts:241-251`: `subscriptions.delete(key)` / `socketClient?.request({ body, onResponse, onError })`; `clients/transports/webSocket.ts:192-198` updates `subscriptionId`). So `watchBlockNumber` and `watchBlocks` over a socket resume by themselves.

**Blocks mined during the gap are not fetched.** The subscription path of `watchBlockNumber` emits what is pushed and nothing else (`actions/public/watchBlockNumber.ts:186-191`); `emitMissed` only works in the polling path (`:140-145`). The app can see the gap: the second argument is the previous number.

- RAN 06 C:
  ```
  server t= 40000 server drops the connection (close)
  server t= 41000 block 104 mined, pushed to 0 subscription(s)
  server t= 42000 connection attempt #2
  server t= 42001 received eth_subscribe id=8 ["newHeads"]
  server t= 48000 block 105 mined, pushed to 1 subscription(s)
  blocks delivered: … t=36000 onBlockNumber(103, prev=102); t=48000 onBlockNumber(105, prev=103); …
  requests made to fetch the gap: 0
  ```
- RAN 07 A (real socket): `upgrades the node saw: 2; eth_subscribe requests: 2` / `blocks delivered: 101 (prev undefined), 103 (prev 101)` / `requests to fetch the gap: 0`.

### A socket that is open but silent

**Nothing detects it.** No timer runs on a subscription; the keep-alive's answer is not awaited; an `eth_subscribe` that is never answered is not timed out either (`clients/transports/webSocket.ts:174-176` uses `rpcClient.request`, the form with no timeout). Absence: read all of `socket.ts` (364 lines) and `utils/rpc/webSocket.ts` (113 lines); the only timers are the keep-alive interval, the reconnect timeout and `requestAsync`'s per-request timeout.

- RAN 06 B (the node stops answering and pushing at t=25 s, the socket stays open, ten minutes):
  ```
  blocks delivered: t=12000 onBlockNumber(101, prev=undefined); t=24000 onBlockNumber(102, prev=101)
  blocks the node mined in silence: 50
  keep-alive pings sent into the silence: 20
  onError calls: 0; connection attempts in all: 1; socket.readyState: 1 (1 = OPEN)
  a request over the silent socket: rejected after 41050 ms: TimeoutError: The request took too long to respond.; times it was sent: 4
  after that timeout: connection attempts in all: 1; onError calls: 0
  ```
  A plain request does fail, after 10 s per try and three retries (41 s), and that failure neither reconnects the socket nor reaches the watcher.

The earlier survey's sentence, "`keepAlive` 30 s, 5 reconnects at a fixed 2 s; no silence detection or backoff in viem", is **right**, with three additions: the keep-alive is a `net_version` request whose reply is ignored; the 5 are consecutive failures, after which the client stops for good and says nothing more; and subscriptions are sent again after a reconnect that works, without the gap.

### By hand, to get S1

- A silence limit: a timer reset by each head, which on expiry tears the subscription down and opens it again (viem will not).
- Growing delay and trying for as long as the tab is visible: viem's five tries at 2 s end in ten seconds, for good. To start again the app must `unwatch()` and watch again (see 7), so it owns the loop.
- The gap: on a head whose `prev` is not `head - 1`, or after any reopen, read what was missed.
- Hide the last value while the subscription is down: viem keeps no value at all, only callbacks.
- Visibility: nothing in the transport knows about a hidden tab.

---

## 7. What `watchBlockNumber`'s `onError` receives, and whether the watcher is dead

| Case                                               | `onError` gets                                                                                                                                                                   | Watcher afterwards                 | Evidence                                                                                |
| -------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------- | --------------------------------------------------------------------------------------- |
| the node closes the socket, reconnect works        | `SocketClosedError` **twice** at the close (the close handler runs for the event and again when viem closes the old socket before reconnecting: `socket.ts:194-202`, `:151-152`) | **alive**: resumes after about 2 s | RAN 06 C; 07 A (real socket): `onError calls: SocketClosedError …; SocketClosedError …` |
| the connection breaks with an `error` event first  | the raw event object (not an `Error`: `socket.ts:204-211` passes it on), then one `SocketClosedError`                                                                            | alive                              | RAN 06 C2: `onError(a plain event {type:'error'}); onError(SocketClosedError …)`        |
| each failed reconnect attempt                      | the event and two `SocketClosedError` more, per attempt                                                                                                                          | still trying                       | RAN 06 D: 16 calls in all; 07 B: `{"SocketClosedError":11,"event:error":5}`             |
| the fifth attempt has failed                       | **nothing further**: the last calls look like all the ones before                                                                                                                | **dead, silently**                 | RAN 06 D: no attempt and no call between t=70 s and t=600 s                             |
| `reconnect: false`                                 | one `SocketClosedError`                                                                                                                                                          | dead                               | RAN 06 E                                                                                |
| open but silent                                    | never called                                                                                                                                                                     | deaf, not told                     | RAN 06 B                                                                                |
| polling watcher (HTTP), a failed `eth_blockNumber` | the request's error, once per failed poll                                                                                                                                        | alive: keeps polling               | RAN 06 H; SOURCE `watchBlockNumber.ts:157-159`                                          |

So `onError` cannot tell "down for two seconds" from "gone": the app has to count or time it itself.

**A dead watcher also deafens the next one.** Watchers on one client with the same options share an observer, and a second call joins the first's without starting anything (`utils/observe.ts:68` `if (listeners && listeners.length > 0) return unwatch`).

- RAN 06 D: `a SECOND watchBlockNumber on the same client, the first not unwatched: connection attempts since=0 blocks delivered=0` / `both unwatched, then a third: connection attempts since=1 blocks delivered=154, 155, 156`.

`watchBlocks` over a socket has one more surprise: it fetches each pushed head's block, and when that fetch fails it calls **`onBlock(undefined)`** (`actions/public/watchBlocks.ts:262-273`: `.catch(() => {})` then `onBlock(block as any, prevBlock as any)`). RAN 06 G (the node cannot serve the head it just pushed): `calls: onBlock(block 101, prev=undefined); onBlock(undefined, prev=block 101); onBlock(block 103, prev=undefined)`.

---

## 8. Several transactions as one unit

**Other than EIP-5792, neither library has the notion.** Absence: searched `viem/actions/wallet`, `viem/actions/public` and `@wagmi/core/src/actions` for `sequence|steps|workflow|flow` (whole words, case-insensitive): matches only in `prepareTransactionRequest.ts` and `estimateFeesPerGas.ts`, neither about a sequence of transactions. The action lists (`ls`) hold single sends (`sendTransaction`, `writeContract`, `deployContract`, their `…Sync` forms) and the four 5792 actions. `multicall` is for reads.

What 5792 gives the app about partial success:

- Whether the batch was atomic: `atomic` in the status (defaulted to `false` by viem when the wallet leaves it out, `getCallsStatus.ts:111`), and `forceAtomic` to demand it up front.
- One number for the batch: 600 is "some calls did, some did not", which viem folds into `status: 'failure'` with `statusCode: 600` (`getCallsStatus.ts:123-124`).
- `receipts`, as the wallet returns them. Which call failed is in there only if the wallet gives one receipt per call in order; viem keeps no mapping from call to receipt, and its own fallback drops the places of rejected calls (RAN 04 C, `receipts=1` for two calls).
- No resume. There is nothing to send "the calls that did not happen" again; the app works out which they were and builds a new batch.
- With the fallback, 600 also covers "the user rejected one and the rest were sent anyway", and calls go out without waiting for the one before, so a call that depends on the previous one's effect (approve, then spend) can be mined before it or fail in the wallet's own simulation. The steps-in-turn of W4 are not what it does.

### By hand, to get W4

All of it: the list of steps, building each from the chain as it is after the one before, the confirm-first summary, sending one, waiting it through (question 1), reading after it (question 2), remembering which steps were sent so a retry starts at the failed one (question 5), watching the signer and chain for the whole run (question 3), holding while the account has pending transactions (the only reads of the `pending` nonce are for choosing a nonce: `prepareTransactionRequest.ts:653`, `nonceManager.ts:139`, `prepareAuthorization.ts:128`; searched `viem/actions/wallet`, `utils/nonceManager.ts` and `@wagmi/core/src/actions` for `'pending'`), and the "terms no longer hold" ending. wagmi and viem supply the single send, the single wait and the errors.

---

## Corrections to the earlier survey

1. **"a node can drop a replaced transaction before the wait first reads it; without `eth_getTransactionBySenderAndNonce` it scans from its start block and misses a replacement mined earlier".** Imprecise. That is the doc comment of the optional `replacement` parameter and describes the wait only when the app passes `replacement: { from, nonce }`. With the hash alone, which is the default and all that wagmi's hook passes unless the app adds it, there is no nonce-slot lookup and no block scan: a transaction the node no longer knows by hash is never matched to a replacement mined before or after, and the wait ends in the timeout (viem, 180 s) or never (wagmi, timeout 0). RAN 01 C1, D1, E1, E2, H.
2. **"wagmi 3's `writeContract` doesn't simulate".** Correct. To add: it also checks the chain only when the call names a `chainId`, and never switches.
3. **"`keepAlive` 30 s, 5 reconnects at a fixed 2 s; no silence detection or backoff in viem".** Correct. To add: the keep-alive is a `net_version` request with a `null` id whose reply nobody reads; the five are consecutive failures and after them the socket client stops for good with no last signal; after a reconnect that works the subscriptions are sent again, and the gap is not fetched.

## What these libraries do that no question asked about, and a library like ours might want

- **A nonce-slot lookup for a transaction the node dropped** (`replacement` with `eth_getTransactionBySenderAndNonce`), where the node has the method. It closes the "replaced before the first read" hole without a block scan.
- **A reorg check tied to `confirmations`**: the receipt is fetched again once deep enough, and a vanished receipt restarts the wait (`waitForTransactionReceipt.ts:337-357`).
- **Chain hooks for replacement**: `chain.transactionReplacement.getKey` / `getReason` for chains where a nonce does not name a slot (`:221-227`, `:504-511`), and `supportsTransactionReplacementDetection`.
- **One poll for many waiters**: waits for one hash with the same options share an observer; each has its own timeout and `signal`.
- **A revert reason by replay** (wagmi): on a reverted receipt it replays the transaction with `eth_call` and throws the reason. It replays at the mined block's end state, so the reason can be wrong or "unknown reason".
- **`sendTransactionSync` / `eth_sendRawTransactionSync`** (viem): the node returns the receipt in the reply to the send; for a wallet's account viem falls back to send, then wait with `checkReplacement: false` and a timeout of `max(3 × blockTime, 5 s)` (`actions/wallet/sendTransactionSync.ts:215-216`, `:351-359`). wagmi has `sendTransactionSync`, `writeContractSync`, `sendCallsSync`.
- **`nonceManager`'s `reset({ nonce })` contract**, with its warning that a failed send does not prove the nonce unused.
- **The 5792 fallback id**: an id that carries the hashes and the chain, so a status can be worked out with no stored state. It fits W5 (nothing persisted) as an idea, though the fallback's behaviour around it does not fit W4.
- **`ChainMismatchError` and `ConnectorAccountNotFoundError`** as named, checkable failures before the wallet is asked.
- **`experimental_preconfirmationTime`**: a chain can set the wait's polling interval and make reads default to `pending` (`createClient.ts:315-319`).

Hazards found on the way, listed once more because a comparison should weigh them:

- The wait rejects with `BlockNotFoundError` for a healthy pending transaction when the announced head cannot be fetched for 12.6 s (RAN 01 J).
- The wait skips blocks that arrive during a scan (RAN 01 I).
- A cancelled transaction resolves the wait with a successful receipt (RAN 01 B2).
- A request over a silent socket takes 41 s to fail and fixes nothing (RAN 06 B).
- A dead socket watcher silences every later watcher with the same options until it is unwatched (RAN 06 D).
- `watchBlocks` over a socket can call `onBlock(undefined)` (RAN 06 G).
- The 5792 fallback goes on sending after a rejection (RAN 04 C).
- A revert returned by an EIP-1193 provider through a `custom` transport with default settings is retried three times (RAN 03 H: `eth_call requests: 4, over 1054 ms`); wagmi's connector client sets `retryCount: 0` (`getConnectorClient.ts:154`), so this bites app-made transports only.

## Not verified

- Whether the app's own RPC endpoints serve `eth_getTransactionBySenderAndNonce` (the brief forbids calling them). go-ethereum, Erigon and Nethermind were checked by one file each, which shows absence in that file only.
- That a Safe can execute with a successful outer transaction and a failed inner call (`ExecutionFailure`): from memory of the Safe contract, not read here.
- Real wallets' behaviour: every wallet in the probes is a script. What MetaMask or a WalletConnect wallet returns for `wallet_sendCalls`, or does with a `from` that is not the selected account, was not run.
- In probe 07 B, `console.error` was called 10 times for 5 failed attempts over a real Bun socket (5 with the stub). viem's source logs once per failed attempt; where the other five come from was not traced.
- The stubbed `WebSocket` is mine. Probe 07 repeats the reconnect, re-subscribe, gap and give-up findings over a real loopback socket; the keep-alive and silence findings rest on the stub and the source.

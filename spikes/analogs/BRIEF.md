# The brief every research agent of this spike was given

The spike compares `src/lib/web3state/` (a layer of this app that will become a standalone library) with the libraries that do part of the same job. An earlier web survey named the analogs but mostly relayed documentation and search snippets. This round verifies behaviour: by running the analog, or by reading its source at a pinned version.

Your job is the analogs named in your own prompt. You do not judge our layer; you establish facts about theirs.

## Rules of evidence

Every claim in your findings carries one of four marks:

- **RAN**: a probe script in your directory showed it. Give the script's name and the lines it printed.
- **SOURCE**: you read it in the analog's source. Give the package and version (or repository and tag or commit), the file path and line, and a quote of at most three lines.
- **DOCS**: only documentation says so. Give the URL and a short quote.
- **UNVERIFIED**: you believe it and could not check it. Say why not.

Prefer RAN, then SOURCE. What you remember about these libraries may be out of date: do not answer from memory, and resolve every version from the npm registry or the repository today (2026-12-02). A claim of absence ("it has no X") says where you looked: the directory and the search pattern. If an earlier claim quoted in your prompt turns out wrong or imprecise, say so plainly.

## Where you work

- Probes and findings: `spikes/analogs/<your group>/` inside the repository (your prompt names the group). Nothing else in the repository is edited. No git command that changes the repository (no commit, checkout, stash, reset).
- Source clones and anything large: the scratch directory your prompt names, never the repository.
- A probe is a plain `.mjs` (or `.ts` that `bun` runs) with exact dependency versions in your directory's own `package.json`. It uses no network: a mock transport, a fake fetcher, fake timers. It prints `PROBE <name>` and then plain lines saying what happened, and ends within seconds. `bun run probes` in your directory runs them all.
- Write the full findings to `spikes/analogs/<your group>/FINDINGS.md`: for each question, the answer in a few sentences and its evidence; then corrections to the earlier survey; then anything the analog does that no question asked about and a library like ours might want.
- Privacy: no request to an outside service carries the user's name, email, the project's name or a path of this machine. Cloning public repositories and installing public packages is fine. Do not call the RPC or subgraph endpoints in `.env`.
- Your final message is a summary of at most 600 words: the answers that matter most, each with its mark, the corrections, and what you could not verify. The detail stays in FINDINGS.md.

## What our layer does

So that you know what to look for in the analog. If a line is unclear, the code under `src/lib/web3state/` decides (the `CLAUDE.md` there is notes, not authority) and `tests/unit/web3state/` shows it running.

### Reading (`Web3Value`)

- **R1. Key.** A value is made from a reader function and a function returning its arguments. The key is the chain id, the reader's identity and the arguments. Nobody names a key. Two values made from one reader and arguments are one value and share one read.
- **R2. Read only while watched.** A value reads only while a Svelte effect reads it, and stops when the last one leaves. Read in a derived that no effect owns, it throws. An option empties the key once nothing watches it.
- **R3. Period.** While watched it reads once per block on a clock shared by all values, or at its own period, or never on its own (`every: Infinity`). No timer fires in a hidden tab.
- **R4. Freshness.** A value coming to be watched is read again when what it holds is older than `freshFor`.
- **R5. After a transaction.** A mined transaction invalidates by tags. Every watched value that names the tag (or names none) reads again; one nobody watches is read when next watched. A counter is taken first: a refresh joins a read in progress only when that read began after the latest transaction that changes the value, and replaces it otherwise. So a read begun before the transaction never answers a refresh after it.
- **R6. Failure.** A failed read keeps the older value beside the error (an option hides it). It is retried at the value's period, or with none after 5, 15 and 45 s and then every minute.
- **R7. Arguments change.** The value is always the one for the arguments now. Options: show the previous arguments' value while the new one loads; wait for typing to stop before reading.
- **R8. Dropped terms.** A tag can be dropped: values that name it lose what they hold at once and read again, with no transaction (a quote that stopped holding).
- **R9. Identity.** A read that brings an equal value keeps the object already held (deep comparison; the values hold bigints).
- **R10. Values from values.** A value whose arguments come from another value reads once that one has landed. Two imperative forms: wait for the value as it is now (always a new read), or take what is held and read only if nothing is.
- **R11. What a reader sees.** `current`, `loading`, `error`, `updatedAt`, `chainId`, `blockNumber`. The twelve situations a reader can be in: (1) nothing asked for; (2) asked for, never read, nobody watches; (3) first read running; (4) waiting for typing to stop; (5) a value, no read running; (6) a value, a newer read running; (7) a value carried over from other arguments, its own read running; (8) failed, nothing to show, no read running; (9) failed, nothing to show, retry running; (10) failed, older value shown, no read running; (11) failed, older value shown, retry running; (12) terms dropped, nothing to show. Situation 5 further hides whether the value is good, too old, or changed by a transaction since.

### Calls to the chain

- **C1. One answer per call per block.** Identical calls (`eth_call`, a multicall batch, a balance) made within a block share one request and one answer, whoever makes them. The answers are emptied at each block and before anything reads in order to act.
- **C2. A pinned block.** A call that names no block is not sent at `latest`. The layer learns the head once per block (asks `eth_blockNumber`, or is pushed it over a WebSocket, or takes the block a transaction was just mined in) and names that block number in every call until the next. The pinned block never goes backwards. A node that does not have the block yet ("header not found") is asked again, six times, 250 ms apart.
- **C3. The chain in every key.** Calls, shared requests and values are keyed by chain id. A read that lands after the chain changed is discarded. Nothing is carried over between chains.
- **C4. A value says where it was read.** `chainId` and `blockNumber` beside `updatedAt`.
- **C5. The beat.** A head pushed over the WebSocket is the beat that has everything watched read again; a timer at the block time is the fallback.

### A pushed value (`Web3Subscription`)

- **S1.** Opens a subscription, holds the latest value pushed, and on a failure or on silence longer than a limit closes it, hides the value and opens it again with a growing delay while the tab is visible.

### Writing (`Web3Transaction`, `Web3Flow`)

- **W1. Seen through.** One transaction: the wallet is asked, the hash is followed to its receipt, a repricing is followed to the new hash, a cancellation is told apart from a revert. Run again, it never sends twice.
- **W2. Reads follow the write.** Before sending, it waits for the reads to reach the block the last transaction was mined in, and has every call asked anew. Once mined, the mined block becomes the floor of the pinned block, the tags are invalidated, and a promise settles when the reads that followed have landed.
- **W3. A request, not a hash.** For an account whose wallet answers with the id of a request carried out later (a multisig proposal), the transaction waits for the one that carries it out and judges from its logs whether it did.
- **W4. A flow.** Several transactions as one piece of work: steps built from the chain as it is, a summary to confirm first, each step in turn, retry from the failed step without resending what was sent. The signer is pinned: a change of account or chain stops or fails the flow. A flow is held while the account has transactions waiting to be mined. A step whose terms (a quote) no longer hold ends the flow as spent: start again, not retry.
- **W5. Nothing persisted.** The layer keeps no record across a page reload.

### Testing

- **T1.** A model of a value (plain data and one step function) and a test that walks the real value to every standing the model reaches and hands it every event (about 34,000 cells).

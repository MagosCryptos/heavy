# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Project Overview

Heavy is a reimagined frontend for the BOLD stablecoin protocol (Liquity V2), built with SvelteKit 3 (Svelte 5), TypeScript, and Viem. It enables users to interact with lending, borrowing, staking, and governance features on Ethereum mainnet.

The original Liquity V2 protocol source code (liquity/bold) is mounted as a git submodule at `submodules/bold/` for reference.

Development plans are stored in `.claude/plans/` directory (gitignored, so local only). Open work is tracked in `.claude/plans/open-work.md`. A finished plan is not kept: what it decided is in `docs/decisions.md` and the commit messages.

Choices that look like bugs but are deliberate (hardcoded MCR/BCR, `maxUpfrontFee`, the CSP's `unsafe-inline` styles, and so on) are in `docs/decisions.md`: read it before "fixing" one.

## Commands

```bash
# Development
bun install          # Install dependencies
bun run dev          # Start dev server (port 5173)
bun run build        # Static production build into build/
bun run preview      # Preview production build

# Type checking
bun run check        # Run svelte-check once
bun run check:watch  # Run svelte-check in watch mode

# All the gates in turn: check, lint, test:run, build. Run before merging
bun run verify

# Formatting (Prettier with prettier-plugin-svelte; there is no ESLint)
bun run format       # Format the repo in place
bun run lint         # Check formatting only, writes nothing

# Testing
bun run test         # Run vitest in watch mode
bun run test:run     # Run tests once
bun run test:run -- tests/unit/troves/hints.test.ts  # Run single test file
bun run test:coverage  # Run once with a v8 coverage report over src/ (untested files show up too)
bun run e2e          # Browser tests against build/ (Playwright; run bun run build first)

# The journeys run on Sepolia only, never on mainnet (tests/CLAUDE.md)
bun run sepolia:env       # Write .env.sepolia (ignored) from upstream's Sepolia deployment and .env
bun run build:sepolia     # Static build for Sepolia into build-sepolia/
bun run sepolia:fixtures  # Make the accounts the journeys act as and meet (needs Sepolia ETH)
bun run codecept          # The journeys against build-sepolia/ (codecept:ipfs under /ipfs/bafytest)
```

## Architecture

Where a directory has more to say, a CLAUDE.md inside it holds it, and it loads when you work with files there: `stores/`, `transactions/`, `internals/web3/`, `internals/protocol/`, `internals/troves/`, `internals/sbold/`, `internals/legacy/`, `internals/leverage/`, `models/`, `query/`, `components/` and `utils/` under `src/lib`, and `src/config/`, `src/routes/` and `tests/`.

- `src/lib/stores/` - Singleton stores on Svelte 5 runes, most of them holding `Web3Value`s, by whose data they hold: `account/` (the connected account's, each value keyed by the account), `protocol/` (the same for every visitor), `sources/` (the RPC's and the subgraph's own state)
- `src/lib/transactions/` - The flows (`defineFlow`), `txContext`, `sendChecked`, approvals and permits
- `src/lib/internals/` - The readers of the chain, the subgraph and the APIs, and the protocol's rules (below)
- `src/lib/models/` - What a page or component reads and keeps instead of calling a reader itself
- `src/lib/components/` - `ui/`, `forms/`, `layout/`, `display/` and the components of each domain
- `src/lib/query/` - How a value is read and kept: `Web3Value` (one that names its key and reads itself while shown: every store's, and a component's or a model's), `Web3Subscription` (a pushed value), the block clock and invalidation, behind one entry point
- `src/lib/utils/` - Pure helpers
- `src/lib/types/` - Core types (`BranchId`, `CollateralSymbol`, `Loan`, `TroveStatus`)
- `src/config/` - Read by `vite.config.ts` in Node as well as by the app
- `src/routes/` - The pages, by SvelteKit file-based routing
- `tests/` - Unit, component and integration tests, the Playwright browser tests and the CodeceptJS journeys

The whole of `src/lib/internals/` is what pages and components never import: `web3/` (this), `graphql/`, `abi/` and `protocol/` below, and the readers of each domain (`troves/`, `governance/`, `earn/`, `legacy/`, `sbold/`, `leverage/`, `redemption/`: each is what reads the chain, the subgraph or an API for that domain). A page gets data from a store, a model (`src/lib/models/`) or a flow, and reaches the protocol's rules through them; the few facts it may know of the deployment are models too (`models/facts/deployment.ts`, `explorer.ts`, `environment.ts`). `tests/unit/architecture/internals.test.ts` fails on any import of `internals/` from `src/routes` or `src/lib/components`, with no exceptions: what a page needs from the rest is a store, model or flow method. `internals/protocol/` imports `types` and `utils`, and the readers import it, never the reverse.

- `internals/governance/` reads what governance holds: `readers.ts` (each returns what it read and throws when it can't, the initiatives a reset must cover included), `userState.ts` (one account's stake and votes, read by the store, by `/account` and by the vote and unstake flows), `bribes.ts` (the bribe scan and its pro-rata arithmetic), `userProxy.ts`, `api.ts`, `stakingRewards.ts`. `internals/redemption/` holds `truncate.ts` (the RedemptionHelper simulation) and `redeemableTroves.ts`; `internals/earn/` an account's stability-pool deposits and the partner vaults with airdrop rewards; `internals/leverage/quotes.ts` the swap quotes

## Key Patterns

**Branch System**: Protocol has 3 collateral branches (ETH=0, WSTETH=1, RETH=2). Use `getBranchContract(branchId, contractName)` for branch-specific contracts.

**Contract Calls**: Read with `readContract`/`readContracts`/`getBalance` from `#lib/query/index.js` (wagmi's shapes; `chainReads.test.ts` fails on wagmi's own), using contracts from `getBranchContract` or `getProtocolContract`: a call is answered by the call for a block, so two readers that make the same call hold one answer, and whatever reads in order to act asks anew (`chainMoved()`, which `txContext` calls before a flow's steps are built and before each is sent, and a value's `refresh()` and `freshValue()` call themselves). Write with `sendChecked` (`#lib/transactions/write.ts`), never `writeContract` directly, and without a `chainId`: it pins the configured chain itself. It simulates the call first on the read config and signs through the wallet stack's config, so a revert comes back as a decoded error before the wallet prompts; wagmi 3's `writeContract` doesn't simulate. It sends a plain account's write with gas over its estimate (`docs/decisions.md`), and a call whose gas can grow by more passes `sendChecked(call, { minGasHeadroom })`, as the votes do (`VOTE_GAS_HEADROOM`); don't estimate gas in a flow. Show failures with `describeTxError`, not `error.message`.

**Store Access**: Import stores directly: `import { wallet, positions } from '#lib/stores/index.js'`. Access state via properties: `wallet.address`, `positions.loans`.

**Reads (Web3Value)**: Every value read from the chain, the subgraph or an API is a `Web3Value`, from `#lib/query/index.js`, the layer's one entry point (`src/lib/query/CLAUDE.md` says how it reads, joins and retries; `tests/unit/architecture/queryEntry.test.ts` fails on an import past it). Made from a reader it names no key, period or tag (`new Web3Value({ label, read: readStakingRewards, of: () => (wallet.address ? [wallet.address] : null) })`: read once a block while shown and after any transaction; one read from the subgraph or an API, or too heavy for each block, says `every: Infinity`, and is read as a page comes to show it and after a transaction). The `source` form that follows, which names a key, is what the layer's own tests still use. Given `label` and a `source` that returns the key and the read (`{ key: ['earnPositions', account], read }`) or null, it is always the value of the key named now, and it reads itself while an effect reads it (a page's template, a component's `$derived`): as it comes to be shown, for each key its source turns to, at `every` (once a block: `BLOCK_TIME_MS`), after a failure (at its period, or with none at 5, 15 and 45 s, then every minute), and after a transaction that changes it (`invalidatedBy`, a `DataTag`). It holds `current`, `loading`, `error` and `updatedAt`. What follows:

- **A page asks a store for nothing.** It reads the store's fields; `refresh()` is for an alert's Retry. What shows nothing (a flow, a read inside a read) asks with a value form: `freshValue()` waits for the value as it is now, `loadedValue()` hands back the one held or waits for one.
- **A store hands a value out through getters, never a `$derived` of its own**, which doesn't count as showing it: a page that read one would show nothing.
- **A value read for the account names the account in its key**, so nothing is cleared on a wallet switch, and a value whose source reads another value reads once the other has landed: no store puts reads in order.
- **A balance, fee preview or quote that a component or a model reads for its inputs is a `Web3Value` too**, not a hand-written `$effect`: its key names the inputs, so the same key again reads nothing however the objects it came from were rebuilt. One read for what is typed says `debounce`, one that shows the last figure while the next loads `keepWhileLoading`, one that must not show on a visit back `forgetUnshown`, and one that holds a quote-bound step's terms `quoteBound`.
- **Two values made from one reader and arguments are one value** (the positions store's deposits and the account page's), and share one read.
- **A model is made while a component initialises**, so its `$derived`s are the component's and a value read through one is shown. A value its page stops showing is read no more, so no value takes a `when`.
- **A figure that moves on its own**, like a debt accruing interest, is read once a block with `every: BLOCK_TIME_MS`. Wallet balances come from `walletBoldBalance` / `walletLqtyBalance` / `walletCollateralBalance` in `#lib/models/account/balances.svelte.js`, never a reader from `internals/`, and are read once a block while a page shows them.
- **The one value pushed rather than read**, the chain head (`stores/sources/chainHead.svelte.ts`, shown in the footer), is a `Web3Subscription`.

**Submitting a Form**: A form's submit is a `FlowAction` (`#lib/transactions/index.js`): `const submit = new FlowAction()`, then `await submit.run('deposit', () => txContext.startFlow(...))`, and the page shows `submit.error` in an Alert and disables its button on `submit.isSubmitting`. `run` never rejects (it logs, and sets `error` through `describeFlowStartError`) and only the newest run writes the state. Don't write an `isSubmitting` flag and a try/catch by hand. Where the submit button would be for a disconnected wallet, render `ConnectWalletButton` (`#lib/components/layout/index.js`).

**Starting a Flow**: `txContext.startFlow(request, openBorrowFlow, { onSuccess, review })` returns whether that flow completed (its own, not whichever one is on screen when it returns). `onSuccess` runs once the flow is confirmed, also through Retry: clear the form there, not after the `await`, since a failed or dismissed flow must leave the form as typed. Don't refresh data in it: the flow names what it changes (its `invalidates`), `txContext` calls `invalidate` (`query/invalidation.ts`) when the flow succeeds, or stops short after a step of it mined (a later step failed, or the modal was closed while a receipt was on its way), and whatever shows that kind of data has registered a refresh, so a page that forgets one can't leave the old figure on screen. A `Web3Value` registers with `invalidatedBy` while it is shown (one a transaction landed for while it wasn't is read as it comes to be shown), and one that holds a quote-bound step's terms passes `quoteBound` (Flow Steps). A refresh is never handed a read that began before the transaction: `invalidate` counts first (`invalidationCount`), and an ask joins a read in progress only when it began at the current count, and replaces it otherwise. `onSuccess` receives a promise that settles once the refreshes have, for a callback that must see the new figures (`await refreshed`, as `VotingPanel` does before it re-seeds the votes). A route test lands a flow with `landFlow` (`tests/mocks/flowLanded.ts`). `review` is a list of rows the modal shows for a confirm-first summary (multiply and loan/leverage use it). A flow started while the account has transactions waiting to be mined (`readWaitingTransactionCount`: the `pending` nonce against `latest`) is `held` first: the modal offers Send anyway or Cancel, and if they land first the flow ends with Start again. The app keeps no record of what it sent (`docs/decisions.md`). One `TxModal` is mounted, in `AppShell`. An approval is for the exact amount the next step spends, never unlimited (`transactions/approvals.ts`). Whether the signer is a Safe is read by `isSafeAccount` inside `startFlow`; don't put Safe state back in the wallet store.

**Flow Steps**: A step whose request carries terms from a DEX quote or a redemption preview (a minimum out, a flash-loan size) is `quoteBound: true`: once its simulation reverts, retrying the same terms can't succeed, so the modal offers "Start again", not Retry, and `txContext` invalidates `quotes`: what holds those terms (the leverage forms' `MatchedQuote`, the redeem page's simulation, a shut-down branch's redeemable troves) is a `Web3Value` with `quoteBound`, which drops them at once and reads them again, so Start again never hands the same terms back. A flow for a request that names one of the user's own troves (rate, adjust, close, delegation, leverage: `OwnTroveRequest`) says `ownTrove: true` to `defineFlow`, which runs `assertTroveOwner` before any step is built, and one that forgets it fails `bun run check`: a stale trove on screen would otherwise turn into a transaction that funds someone else's position. The step builders (`getAdjustTroveSteps`, …) do not check, so a caller goes through the flow's `getSteps`.

**Showing Numbers**: Pass `Amount` / `TokenAmount` the raw bigint, with `units` (16 for a 1e18 fraction shown as a percent), never `Number(x) / 1e18` or `toFloat`: it formats exactly, shows dust as `<0.01` with every digit on hover, and null as "—". A preview of a change is an `UpdateBox` of `ValueUpdate` rows (before → after), whose risk badges are `brief`.

**Risk and Limits**: Liquidation risk has one scale, `getPositionRisk` and `toRiskBadgeLevel` in `internals/protocol/rules.ts` (LTV against 1/MCR), which a form reads through `assessPosition` (`models/loan/positionAssessment.ts`). The ratio floor of an operation is `getMinCollateralRatio(branchId, inBatch)`, which is MCR + BCR in a batch. A form whose operation BorrowerOperations gates on the branch's TCR (open, adjust, lever, close, a rate or batch change that charges a fee) calls `ccrRestrictionFor(operation, branchId, change)` (`models/loan/positionAssessment.ts`, which judges `ccrRestriction` in `internals/protocol/rules.ts` against the totals the safety-mode store last read) and disables its submit on a result: all bigint, the upfront fee counted as debt, unknown totals never block. Whether a loan can be levered, or closed from its collateral, is whether the leverage zapper is its receiver (`isLeverageZapperReceiver`), which the loan layout reads once and shares as `leverable` through `getLoanContext()`; the subgraph's `mightBeLeveraged` only says how the loan was opened, and stands in for a failed read.

**External Data**: JSON from a service goes through `fetchJson` (`utils/fetchJson.ts`: 10 s timeout, status check, validate hook); the governance API's `initiatives.json` through `fetchApiInitiatives`, shared by whoever asks within the block, as every subgraph query is (`sharedRequest`, `#lib/query/index.js`). A link from external data goes through `httpsUrl` (`utils/safeUrl.ts`), and an image from it is kept only on an origin the CSP's `img-src` lists (`internals/earn/airdropVaults.ts`). Every background read is on the query layer's timers (a value's `every`, the block clock's beat, a retry), which skip a hidden tab (`query/poll.ts`, internal to the layer); nothing outside it keeps an interval for data, and governance's clock (`nowSec`) ticks on the block beat, as the chain's time moves. Every period comes from `utils/timing.ts`: a chain value is re-read at `BLOCK_TIME_MS` (12 s, the slot time; prices, Safety Mode, shutdown, loans, quotes, previews, RPC health), figures no form acts on at `SLOW_REFRESH_MS` (five blocks: the pools), a request gets `NETWORK_TIMEOUT_MS`, a failed read waits `retryDelay(failures)`, typing `INPUT_DEBOUNCE_MS` (`debounce: true`); a value with a reason of its own is a named constant where it is used, and `tests/unit/architecture/timings.test.ts` fails on a bare number of milliseconds. The governance period comes from the clock (`governancePeriodAt`), not from a fetched snapshot; the voting-power share divides by all staked LQTY (`governance.totalStake`); the proxy address comes from `readUserProxyAddress`, never from `deriveUserProxyAddress` alone.

**Accessibility**: A control with no visible label passes `ariaLabel` (`Slider`, `Input`, `Checkbox`; `Slider` also `valueText`), a toggle `Button` passes `pressed`, and where a page shows two risks `RiskBadge` gets a `kind`. `Tabs` that switch what is shown below them take a `panelId` (`$props.id()`), and the element that shows it spreads `tabPanel(panelId, active)` (`ui/Tabs.svelte`), so no page writes the ids that link them. `Modal` makes the rest of the page inert itself.

**Typed Numbers**: Parse what users type with `parseDecimal` (amounts) and `parseRatePercent` (rates, percent to the 1e18 fraction) from `#lib/utils/decimal.js`, never `parseFloat` or `parseEther`. They are exact, accept ',' as the decimal separator, and return null for malformed text, which the form shows with `INVALID_NUMBER_MESSAGE`. Use `toFloat` only for display maths.

**Static Deployment**: The app ships as static files through `adapter-static`, with no server. The root `src/routes/+layout.ts` sets `ssr = false`, `prerender = true` and `trailingSlash = 'always'`. Because of the trailing-slash setting, a pathname passed to `resolve()` or used as a `TxFlowLink.path` ends in a slash (`resolve('loan/close/')`), and the dashboard is `'/'`; the typed `Path` rejects other forms. A route with a parameter lists its pages in an `entries()` export in its `+page.ts`. To tell which page is showing, compare `page.route.id`, not `page.url.pathname`: on an IPFS gateway the pathname starts with `/ipfs/<cid>`. See the README's Deploying section.

**Buttons**: Every raw `<button>` in a `.svelte` file has a `type`: without one it submits the form around it, and the collateral picker, the tabs and a modal's close button once started a flow that way. `ui/Button` defaults to `type="button"`. `tests/unit/architecture/buttonTypes.test.ts` fails on a bare `<button>`.

**Layers**: Which `src/lib` directory may import which is the table in `tests/unit/architecture/layers.test.ts`, read bottom up (`utils` imports no other directory; `query` none either: it is a library in waiting, which will be taken out of the app, so it imports nothing of it and is told its timings by the root layout (`configure(QUERY_TIMINGS)`; `queryBoundary.test.ts`); `internals/web3` only `internals/abi`, `types` and `utils`; `internals/protocol` only `types` and `utils` (`protocol.test.ts` also fails on a package but viem, a Svelte module or a `fetch`), and every other `internals/<name>` is a layer of its own that imports `internals/protocol`, never the reverse; `stores`, `transactions` and `models` sit above them; `components` have a row in it too (`models`, `query`, `stores`, `transactions`, `types`, `utils`, and no `internals/<name>`: `internals.test.ts` says the same of the routes), and a table of their own for their subdirectories: `ui` imports nothing but itself, `display` only `ui`). The test fails on an import outside the table, and on an allowed edge nothing uses, so adding a directory or an edge is a deliberate edit of the table. The reason it exists: `transactions/index.ts` re-exports `txContext`, which imports the stores, so a domain module importing that barrel would close a cycle. Keep a shared helper in the lowest directory that can hold it (`internals/troves/troveData.ts` is not in `transactions/` for that reason).

**Imports**: `src/lib` is reached through the `#lib` subpath import declared in `package.json` (SvelteKit 3 no longer provides `$lib`). Specifiers need the full file path with extension (`#lib/internals/protocol/rules.js`, `#lib/stores/index.js`), relative ones too (`./chainIndex.js`; `./wallet.svelte.js` for a runes module), which `tests/unit/architecture/imports.test.ts` enforces. `src/config` is the exception: Node reads it as well, so it names `.ts`. Kit configuration lives in the `sveltekit()` plugin options in `vite.config.ts`; there is no `svelte.config.js`. Public env vars are declared in `src/env.ts` and imported from `$app/env/public`. `__BUILD_INFO__` (version, app commit, the submodule's pinned contracts commit) is inlined by `vite.config.ts` from `src/config/buildInfo.ts`; `vitest.config.ts` defines a fixed one for tests.

## Testing

Vitest with jsdom. How the test directories, the mocks, the browser tests and the CodeceptJS journeys work is in `tests/CLAUDE.md`.

A new test must be able to fail: prove it by breaking the code it covers and watching it fail, and don't write tests that echo a constant or a label.

`tsconfig.json` has `noUnusedLocals` and `noUnusedParameters` on (dead code fails `bun run check`) and `noUncheckedIndexedAccess`: `xs[i]` is `T | undefined`, so `src` handles the gap (`?.`, a guard, `.at(-1)`, or looping with `.entries()` over the list the index came from) and a read batch whose result is missing counts as a failed read; a `!` is for tests, where a missing element fails the test anyway.

## Environment

Copy `.env.example` to `.env`; it carries the Ethereum mainnet chain config and contract addresses. A variable `src/env.ts` declares without a default must be defined or the build stops with `env_invalid`, but a value may be empty, and two are empty in the example: `PUBLIC_WALLET_CONNECT_PROJECT_ID` (empty, reads work but AppKit isn't created, so no wallet can connect, and the read fallback to WalletConnect's RPC is off) and `PUBLIC_SUBGRAPH_URL` (empty, the app runs on chain reads and a banner says the data is degraded). The example sets `PUBLIC_CHAIN_RPC_URL` to `https://ethereum-rpc.publicnode.com`, which the build also reads through when it is left empty. `PUBLIC_CHAIN_WS_URL` (optional, `wss://`) is the RPC's WebSocket, which pushes each new block to the footer; empty, no socket is opened. publicnode and dRPC (`eth.drpc.org`) serve both; 0xrpc.io has no WebSocket. The README's Deploying section lists which values are compiled in and which `_app/env.js` supplies at runtime. The toolchain (Bun 1.4.2 or newer; Node 22.22.2 or newer on 22, 24.15.0 or newer on 24, or 26 and up) is in `package.json` `engines`, which `.npmrc`'s `engine-strict` enforces.

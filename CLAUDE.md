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
```

## Architecture

### State Management (`src/lib/stores/`)

Uses Svelte 5 runes with class-based stores. Each store is a singleton class using `$state` and `$derived` runes:

- `wallet.svelte.ts` - Connection state via wagmi
- `positions.svelte.ts` - User's earn/loan/stake positions
- `troves.svelte.ts` - User's trove (loan) data
- `pools.svelte.ts` - Stability pool stats per branch (on `CachedResource`, below)
- `governance.svelte.ts` - Voting power and initiatives
- `sbold.svelte.ts` - SBOLD vault position and stats
- `liquityStats.svelte.ts` - Liquity Stats API data (APRs, TVL)
- `prices.svelte.ts` - Token prices
- `stats.svelte.ts` - Protocol-wide statistics: each branch's debt and trove count come from TroveManager (the subgraph's brackets hold debt as last recorded, a fraction of a percent short), and the brackets (read and computed over in `internals/troves/brackets.ts`) serve the debt in front, the average rate and the rate chart
- `delegates.svelte.ts` - Known delegates information: the list is a `CachedResource`, and a delegate's figures are read per branch and address by the callers (`fetchDelegates`, through `DerivedResource`; the reads are `readBatchManagers` in `internals/troves/batchManagers.ts`), which is not a value a store keeps
- `shutdown.svelte.ts` - Per-branch shutdown detection (`TroveManager.shutdownTime`)
- `safetyMode.svelte.ts` - Per-branch TCR vs CCR (recovery-mode) detection
- `rpcHealth.svelte.ts` / `subgraphHealth.svelte.ts` - Data-source health behind the RPC/subgraph-down banners. The subgraph's mirrors what the GraphQL client reports for each query (`graphql/status.ts`). The RPC's is a `getBlockNumber` check that decides when it is down, but the read transport reports every request (`web3/rpcStatus.ts`): one that came back clears the banner and spares the next check, one that couldn't reach the RPC (not a revert) asks for a check at once
- `legacy.svelte.ts` - The connected account's V2-Legacy positions, behind the legacy banner and `/legacy`
- `dataSources.svelte.ts` - The RPC and subgraph overrides in effect (read once: saving them reloads the page), and `verifyStoredRpc`, which the root layout calls at boot to drop a stored RPC that serves another chain or is behind

The stores that read a chain, subgraph or API value (`shutdown`, `pools`, `safetyMode`, `prices`, `stats`, `liquityStats`, the sBOLD vault's figures, the wallet's ETH balance) hold a `CachedResource` (`utils/reactive/cachedResource.svelte.ts`): a value read through `@tanstack/query-core` and kept in `$state` (`current`, `loading`, `error`, `failedAt`, `lastUpdated`, `fetch()`, `start(ms)`, `clear()`). It keeps the last value when a read fails, lets only the newest read land, polls while the tab is visible (at the shortest interval its `start`s asked for; a stop ends its own), is read again by a transaction once it has been asked for, a failed read included (`clear()` forgets that), and `fetch` / `start` are untracked, so a caller's `$effect` doesn't subscribe to the read. `internals/troves/branchFigures.ts` is the one TroveManager multicall that `safetyMode`, `stats` and `pools` share while it is in flight. Check a new store on `CachedResource` by counting requests in a built page: a unit test did not show the double read an effect once caused.

A store that holds the connected account's data registers how to drop it where it is created (`registerAccountStore` in `accountStores.ts`), so `clearAccountData` (`accountData.ts`, run by `watchAccountData` when the account changes or disconnects) empties it; `tests/unit/stores/accountStores.test.ts` fails for a store with a `clear` that did not. Pages fetch the new account's data themselves: there is no store-level refetch. The earn positions, the V2-Legacy positions and the sBOLD position are `CachedResource`s keyed by the account (`argKey`, `fetch(account)`): a read that lands for an account the wallet has left stays under that account's key and is never shown as the new one's, so those stores have no latest-wins guard of their own; nothing is read for one until `fetch` names the account. `governance` and `troves` hold several `CachedResource`s each, because they read in sequence: governance's initiatives, user state, epoch, total stake and the lists read for the initiatives (keyed by the account or the list they were read for), the troves' listing (subgraph, else the chain), the check for loans the subgraph lacks, and the live reads. The sequence (`refresh`, `fetchTroves`) keeps one guard, since each `CachedResource` shows the read it was last given. A `CachedResource` with `dropOnFailure` shows nothing after a failed read instead of the last value (governance's user state: votes are sized from it).

### Transaction System (`src/lib/transactions/`)

Multi-step transaction flows with approval handling:

- `types.ts` - Request/response types for all flows (borrow, repay, stake, etc.)
- `context.svelte.ts` - Global transaction state manager. `executeSteps` is `runStep`, `resumeStep` and `submitStep`; the decisions are pure functions with their own tests: what to do with a step that already has a transaction and what a Safe's execution receipt means (`stepResume.ts`, with `findSafeExecution` in `web3/wallet/safeExecution.ts`), and whether a replacement still does the step's work (`judgeReplacement` in `mining.ts`, which also waits for the receipt)
- `flows/` - One module per kind of flow (`openBorrow`, `adjustTrove`, `closeTrove`, `earnDeposit`, `earnWithdraw`, `stake`, `leverage`, `governance`, `sbold`, etc.), each exporting its flows as constants named for the request's `flowId` (`openBorrowFlow`). `defineFlow` (`defineFlow.ts`) fixes a flow's request type: its steps, success message and links all take the request `startFlow` was given, so `startFlow` accepts a flow only with the kind of request it was written for (`tests/unit/transactions/flowBinding.types.ts`), and a flow must say where Back leads (success leads to the dashboard unless it says otherwise)
- `write.ts` - `sendChecked`; `errors.ts` / `startError.ts` - `describeTxError` and `describeFlowStartError`, which turn a revert or a failure to build the steps into text
- `flowAction.svelte.ts` - `FlowAction`: a form's submit (see Key Patterns)
- `allocationArgs.ts` - The three lists `allocateLQTY` takes, one entry per initiative at the same position, built from `InitiativeAllocation` records (an initiative, `for` or `against`, an amount): a request and an unstake's re-vote carry the records, never the lists, so they can't differ in length, and an allocation of 0 (which the contract rejects as "voting nothing") is left out
- A flow's `invalidates` - Which kinds of data (`DataTag`: balances, loans, branches, earn, stake, sbold, legacy) the flow changes; `defineFlow` requires it, so a flow added without it fails `bun run check`. `txContext` invalidates them when the flow succeeds (see Starting a Flow)
- `approvals.ts` - `approvalSteps`: the step that approves a spender for exactly the amount the next step spends, or none when the allowance already covers it
- `permit.ts` - EIP-2612 permit signing. Staking LQTY from a plain account (no code, or an EIP-7702 delegation: `isPlainAccount` in `web3/wallet/safe.ts`) is one "Sign & stake" step, `depositLQTYViaPermit`; other accounts, and a wallet whose signature LQTY can't check, deploy the proxy, approve and stake

### Web3 Layer (`src/lib/internals/web3/`)

The whole of `src/lib/internals/` is what pages and components never import: `web3/` (this), `graphql/`, `abi/` and `protocol/` below, and the readers of each domain (`troves/`, `governance/`, `earn/`, `legacy/`, `sbold/`, `leverage/`, `redemption/`: each is what reads the chain, the subgraph or an API for that domain). A page gets data from a store, a model (`src/lib/models/`) or a flow, and reaches the protocol's rules through them; the few facts it may know of the deployment are models too (`models/facts/deployment.ts`, `explorer.ts`, `environment.ts`). `tests/unit/architecture/internals.test.ts` fails on any import of `internals/` from `src/routes` or `src/lib/components`, with no exceptions: what a page needs from the rest is a store, model or flow method. `internals/protocol/` imports `types` and `utils`, and the readers import it, never the reverse.

- `wallet/appkit.ts` - The wallet stack: AppKit, its wagmi adapter (whose config holds the connection), WalletConnect and the Coinbase/Base SDKs. Never import it statically: `wallet/walletStack.ts` loads it on demand (on Connect, or at startup for a remembered connection), and `tests/unit/architecture/walletStack.test.ts` fails on any other importer
- `index.ts` - How the app reaches the chain and the wallet, and the module tests mock as "the chain": `wagmiConfig`, `chain`, the contract getters, the wallet stack, Safe detection and the balance readers. Code outside `web3/` imports those names from it, never from the member file (`tests/unit/architecture/web3Barrel.test.ts`); what the deployment is (`BRANCHES`, `getBranch`, `isWethBranch`, `CHAIN_CONFIG`, the service URLs) comes from `env.ts`, and the Safe refusal texts from `wallet/safeMessages.ts`, which stays apart so as not to load wagmi
- `contracts.ts` - Contract getters with typed ABIs: `getBranchContract(branchId, 'TroveManager')`, `getProtocolContract('Governance')`
- `config.ts` - Chain configuration from env vars, and `wagmiConfig`: the plain config every read, simulation and receipt wait uses (no connectors, no storage). Its transport reports each request's outcome to `rpcStatus.ts`
- `env.ts` - Branch configs (ETH/WSTETH/RETH), protocol contract addresses, `toBranchId`. The three branches are one list (`BRANCHES`); a fourth would also touch the env var declarations, the MCR/BCR tables in `internals/protocol/rules.ts` (a branch missing from them throws, it doesn't default) and the dashboard's hand-listed symbols. `tests/unit/architecture/branchRegistry.test.ts` fails on a symbol list, a symbol-to-id map or a test for branch 0 written anywhere else
- `abis.ts` - Each contract's ABI by the name `getBranchContract` / `getProtocolContract` take, apart from `env.ts` so tests can read them without the build's addresses
- `balances.ts` - Wallet balance readers (BOLD, LQTY, collateral, the account page's token list); pages read them through `models/account/balances.svelte.ts`
- `results.ts` - `requireResults`: `readContracts` returns `{status: 'failure'}` instead of throwing, so a batch whose result matters passes through it, and a failed read throws rather than becoming a zero
- `wallet/safe.ts` - Safe detection from the chain (`isSafeAccount`, read by `txContext.startFlow`), and the Safe Transaction Service client that follows a Safe's proposals. Without `PUBLIC_SAFE_API_URL`, a Safe's transactions are refused. `safeExecution.ts` judges a receipt against a Safe transaction (only an `ExecutionSuccess` for this `safeTxHash` from the user's own Safe confirms a step; the service's answer alone doesn't); `safeMessages.ts` holds the refusal texts apart from `safe.ts`, which loads wagmi
- `dataSourceOverride.ts` - A user's own RPC and subgraph from the Data sources modal (opened from About, or the RPC-down banner), kept in localStorage and applied at load (`CHAIN_CONFIG.rpcUrl`, the graphql client). An RPC must be on the hosts in `src/config/rpcAllowList.ts`, which the CSP allows too, and serve this chain (checked again at each load: `checkStoredRpc` also wants a recent head); a subgraph must be the configured one's host and subgraph id, only the key may differ. Neither applies on a shared gateway path (`utils/gatewayPath.ts`: `/ipfs/`, `/ipns/`)

### Protocol (`src/lib/internals/protocol/`)

The protocol's rules. Pages don't call them: a model, store or flow does (`VotingForm` and `governance.votingPowerShareOf` for governance, `pools.previewChange` for the stability pool, `legacy.closeBlocker` for the V2-Legacy close, `RedeemForm` and `UrgentRedemption` for the redemptions, `assessPosition`, `ccrRestrictionFor`, `leverageLimits`... for the loan forms), so a rule that decides what a form lets through or says belongs in a model (`positionChecks.ts`), not here.

- `rules.ts` is the protocol's rules and maths as pure functions, which a model, store, flow or reader decides with, in sections: leverage, ccr, risk (one scale for liquidation risk; the ratio floors), the redeem pages' rules (`redemptionSimulation`, `redemptionQuote`, which no flow imports, and `urgentRedemption`, the maths of redeeming a shut-down branch's troves), constants, feeRules, governanceStatus (statuses, the cutoff, the period, `EPOCH_DURATION`), legacyClosing, stabilityPool, troveStatus and votingPower. It imports only `types`, `utils` and `src/config`, and `tests/unit/architecture/protocol.test.ts` fails on any other import, any package but viem, a Svelte module or a `fetch`

### Data Fetching (`src/lib/internals/graphql/`)

GraphQL client for The Graph subgraph queries. Protocol data fetched via `graphql-request`.

### Components (`src/lib/components/`)

- `ui/` - Base components (Button, Input, Modal, Tabs, Slider, etc.). `Icon` draws every icon: a new inline `<svg>` elsewhere fails `tests/unit/architecture/icons.test.ts`
- `forms/` - Form inputs (AmountInput, CollateralSelector, InterestRateField). The models behind the forms are in `src/lib/models/` (below)
- `layout/` - App shell (AppShell, TopBar, BottomBar, Screen, WalletMenu, ConnectWalletButton, FramedNotice, which replaces the app inside another site's frame), the Data sources modal (DataSourcesModal), and the footer's About modal: the build, its data sources, the services that receive the wallet address, and every configured contract, with URLs shown and copied by origin only (`#lib/models/facts/environment.ts`), since they carry API keys
- `display/` - Data display (Amount, TokenAmount, PositionCard, RiskBadge). `StatCard` is the label-and-value card; it was drawn on three pages before
- `transactions/` - Transaction UI (TxModal, TxStepList)
- `governance/` - Voting components
- `delegation/` - Batch manager delegation
- `banners/` - Shutdown, safety-mode, oracle-failure, redemption-shielded, data-source, IPFS-path, legacy and Liquity V1 banners
- `loans/` - `ChainListedLoans`, shown when loans came from the chain because the subgraph failed or is behind it, with a field to add a missing one by id
- `earn/`, `redemption/`, `stake/` - Load-failure alerts, redeem trove selection, stake action form

### Routes (`src/routes/`)

SvelteKit file-based routing:

- `/` - Dashboard with protocol stats
- `/borrow/[collateral]` - Open new loan (`eth`, `wsteth`, `reth`)
- `/loan` - Manage existing loan, picked by query params (`?coll=&trove=` or `?id=`); tabs `/loan/colldebt`, `/loan/rate`, `/loan/leverage`, `/loan/close`
- `/earn` - Stability pool overview; `/earn/[pool]` deposit/withdraw/claim; `/earn/sbold` SBOLD vault
- `/stake` - LQTY staking hub; `/stake/stake`, `/stake/unstake`, `/stake/claim`, `/stake/vote`, `/stake/bribes`
- `/multiply/[collateral]` - Leveraged positions
- `/redeem` - BOLD redemptions; `/redeem/shutdown` urgent redemption on a shut-down branch, offering every trove of it (the getter is paged, and troves outside `SortedTroves` that still owe something are added)
- `/account` - Balances and every position of the connected wallet, or of any account named by `?address=`; read through per-address readers (`readAccountTroves`, `readEarnPositions`, `readGovernanceUserState`), never the account stores
- `/legacy` - V2-Legacy positions (the first V2 deployment): close loans, withdraw deposits, unstake LQTY; reached from its banner, not the nav
- `/transactions` - Current flow status (not linked from nav)

### Contract ABIs (`src/lib/internals/abi/`)

TypeScript ABI definitions for all Liquity V2 contracts.

### SBOLD Utilities (`src/lib/internals/sbold/vault.ts`)

SBOLD vault integration (K3 Capital managed auto-compounding vault):

- Position fetching and stats
- Deposit/redeem previews
- Weighted APR across stability pools: each pool's 1-day average APR, weighted by the vault's split. The vault lists its pools by its own slot, so a weight goes to the branch whose stability pool the vault names, and a pool that is none of ours fails the stats read

A read returns null only when sBOLD is off (`PUBLIC_CONTRACT_SBOLD` unset); a failed read throws. K3's vault address is pinned in `src/config/sbold.ts` for chain 1: the build refuses another address there, and the app leaves sBOLD off if `_app/env.js` is edited to one. The `sbold` store keeps the last figures it read and sets `positionError`/`statsError`, and a figure it hasn't read is null, never a stand-in such as a rate of 1.

### Troves (`src/lib/internals/troves/`)

The subgraph says which troves exist and the chain says what they hold now. The `Loan` (in `types/`) is the subgraph row as the app shows it: `live.ts` builds it from the row (`indexedLoan`) and lays the chain's figures over it (`formatLive`, which builds a new loan rather than editing the row): What the chain said about a trove is one `ChainRead` (its figures, zombie flag, closure and batch manager, from one read) in `LiveState.reads`, with `failed` for the troves whose latest read failed, which keep their earlier read. `Loan.figures` is `'indexed'`, `'live'` or `'failed'`, so a page that sizes or gates on debt or collateral (`loan/colldebt`, `rate`, `leverage`) waits for the loan context's `liveFigures` and the layout offers a retry, instead of acting on figures that aged or whose re-read failed. `Loan.collateralIndex` is a `BranchId`, parsed once from the row (`troveBranch`); a row on a branch this deployment lacks is left out and logged (`knownBranchTroves`).

The subgraph can be behind the chain: `unindexed.ts` compares the listed count with the TroveNFT balance and completes a short list from the chain (`unindexedCount`). When the subgraph fails, the `troves` store lists the account's troves from the chain (`chainIndex.ts`: owner-index scan, then a sorted-list scan if the TroveNFT balance isn't accounted for) and sets `source: 'chain'` and `unlistedCount`. `lookup.ts` finds a trove by a typed id; only one the account holds is added. `troveData.ts` reads a trove from TroveManager and BorrowerOperations and holds `assertTroveOwner`, which `defineFlow` runs before it builds the steps of a flow that acts on a trove (rate, adjust, close, batch delegation, leverage).

`brackets.ts` reads the subgraph's interest-rate brackets (paged) and computes from them the debt in front of a rate, a branch's average rate and its rate chart; the `stats` store holds them. `branchFigures.ts` reads each branch's collateral, debt, CCR and trove count in one multicall, shared by the stores that need them. `hints.ts` finds the sorted-list hints an insertion needs, and `fees.ts` predicts an operation's upfront fee from HintHelpers (the pages preview it through `models/loan/upfrontFee.svelte.ts`, and the rate and batch flows cap `maxUpfrontFee` at it plus headroom, the fee rules in `internals/protocol/rules.ts`); its trove-status section says which subgraph statuses are still a live loan.

`zapper.ts` holds `getLeverageZapper` (the branch's zapper: WETH on the ETH branch, LST on the others, which a plain borrow opens through as well as a leveraged one) and `isLeverageZapperReceiver`; `collSurplus.ts` reads the collateral a liquidation left for an account. A flow's file holds steps and nothing a page calls: `transactions/flows/index.ts` exports flows only (`tests/unit/architecture/flowsBarrel.test.ts`). `accountTroves.ts` lists any account's troves for `/account`. `models/loan/loanView.ts` is the display model of the loan pages, and `models/loan/loanRoute.ts` is what `loan/+layout.svelte` decides from the URL and the account's troves (which loan, whether to look a linked one up on the chain, borrow or multiply mode, the tabs and the one to open on), tested apart from the markup. `models/loan/loanScreen.svelte.ts` (`LoanScreen`) applies those decisions reactively and is the layout's model and the context its tabs read (`LoanContext`, in `loanView.ts`): the loan the link names, the by-id lookup, whether the zapper can lever it, the mode, the default tab, a liquidated loan's surplus and the shutdown flag; the layout keeps its markup, navigation (`goto`, the tab change, the shutdown redirect) and the claim's `startFlow`.

### Other `src/lib` modules

- `models/` - What a page or component reads and keeps instead of calling a reader itself (`*.svelte.ts`, created while a component initialises). Grouped by what they are about: `loan/` (the loan pages, the open forms and the quotes, positions and checks they share), `redeem/`, `governance/` (vote form, bribe scan, staking rewards), `account/` (balances and their checks, `walletResource`, `viewedAccount`, the V1 reads), `earn/` (sBOLD previews, airdrop vaults, `poolWithdrawal`), `facts/` (`deployment`, `explorer`, `environment`); `dataSourcesForm` stands alone. A model shares no file name with the store or reader it reads (`sboldPreviews` / `stores/sbold`, `bribeScan` / `internals/governance/bribes`, `walletStakingRewards`, `redemptionSimulator`, `dataSourcesForm`). The models are: `CollateralDeposit` and `RateChoice` (what `borrow` and `multiply` share to open a loan), `AdjustLoanForm`, `CloseLoanForm`, `RateChangeForm` and `LeverageChangeForm` (one per `/loan` tab: the typed fields, the figures before and after, what holds the change back and the request; each extends `LoanTab`, which reads the layout's `LoanScope` from `loanView.ts` and passes it as a getter, and a page keeps its markup, its `FlowAction` and the `startFlow`), `loanReads` (the collateral surplus and the leverage zapper's receiver, read for the loan on screen), `poolWithdrawal` (what a stability-pool withdrawal claims), `RedeemAmount`, `RedeemForm` (the redeem page's amount, iteration limit, simulation and request) and `UrgentRedemption` (the shut-down branch's: amount, slippage, the troves taken or picked, the request), `DataSourcesForm` (the Data sources modal's texts, checks and save), the balances (`walletBoldBalance`, `walletLqtyBalance`, `walletCollateralBalance`, `accountTokenBalances`: `DerivedResource`s that are null with no account and read again after a transaction), `walletResource`, the same for any other balance or position, `predictedUpfrontFee`, `viewedAccount` (the account page's sections, for the account named by `?address=`), `RedemptionSimulator` and `redeemableTroves`, `openLeverageQuote`, `leverageChangeQuote` and `quoteCloseFromCollateral` with `MatchedQuote`, `sboldDepositPreview`/`sboldRedeemPreview`, `latestTroveData`, `scanBribes`, `walletStakingRewards`, `VotingForm` (the vote page's allocations, the rows they make and whether they can be cast), and the V1 and airdrop-vault reads; `deployment.ts` (the branches and which optional parts are on, and the yBOLD link; it re-exports the few names from `internals/web3/env.ts`), `explorer.ts` (block-explorer links) and `environment.ts` (what the About modal lists, every URL cut to its origin) are what a page or component may know of the deployment it runs in; `loanView`, `loanRoute`, `positionAssessment`, `leverage` and `redemptionRisk` are plain functions: the loan pages' display model (with `liveLoans` and `rateCooldown`), what the loan layout decides from the URL (with `closedStatus`), how a position on screen reads (`assessPosition`: LTV, liquidation price, risk badge and status; `ccrRestrictionFor`: the branch's collateral-ratio check against the safety-mode totals; `maxLtvLabel`), the leverage a branch offers and its conversions, and how exposed a rate is to redemptions. A model that must also be read at the moment a transaction starts re-exports that one reader (`readBoldBalance`, `readLatestTroveData`). The limits they apply are in `positionChecks.ts` (MIN_DEBT, rates, the batch floor and its message, the gate on a position's risk (`riskAllowsSubmit`, `isPastLiquidation`) and the most collateral that can leave a loan), `balanceChecks.ts` (what the wallet allows) and `internals/protocol/rules.ts`
- `internals/governance/` reads what governance holds: `readers.ts` (each returns what it read and throws when it can't, the initiatives a reset must cover included), `userState.ts` (one account's stake and votes, read by the store, by `/account` and by the vote and unstake flows), `bribes.ts` (the bribe scan and its pro-rata arithmetic), `userProxy.ts`, `api.ts`, `stakingRewards.ts`. `internals/redemption/` holds `truncate.ts` (the RedemptionHelper simulation) and `redeemableTroves.ts`; `internals/earn/` an account's stability-pool deposits and the partner vaults with airdrop rewards; `internals/leverage/quotes.ts` the swap quotes
- `utils/` - Pure helpers, in two groups: how a read is kept and refreshed in `reactive/` (`cachedResource.svelte.ts`, `derivedResource.svelte.ts`, `invalidation.ts`, `poll.ts`, `sequenceGuard.ts`), and the generic ones at the top (`format.ts`, `decimal.ts`, `fetchJson.ts`, `gatewayPath.ts`, `loanMode.ts`...). A `utils` file imports no other `src/lib` directory
- `src/config/` - Read by `vite.config.ts` in Node as well as by the app, so it imports nothing from `src/lib`: `csp.ts` (the Content Security Policy), `addresses.ts` (the build's check of every contract address against the submodule's deployment file), `buildInfo.ts` (`__BUILD_INFO__` and the version name), `rpcAllowList.ts`, `legacy.ts`, `sbold.ts`

### Legacy (`src/lib/internals/legacy/`, `src/config/legacy.ts`)

V2-Legacy is the first V2 deployment, with its own BOLD, governance and branches; its addresses are in `src/config/legacy.ts`, pinned against the submodule, each branch's BorrowerOperations and TroveNFT too (a close goes to the pinned address, never one the TroveManager reports). `internals/legacy/positions.ts` reads an account's troves (enumerated on chain), deposits and stake, and `internals/protocol/rules.ts` gives each trove its close route (and the reason it can't be closed): the zapper that is its remove manager, BorrowerOperations when it has none, or a refusal (unknown manager, or a branch's last trove, which the protocol won't close before shutdown). `flows/legacy.ts` closes, withdraws and unstakes. `internals/legacy/v1.ts` reads what an account still has in Liquity V1, for two info banners. `PUBLIC_LEGACY_CHECK=false` turns the legacy check off.

### Leverage Utilities

Leverage/multiply position calculations are in `internals/protocol/rules.ts`, reached through `models/loan/leverage.ts`; the swap quotes in `internals/leverage/quotes.ts`, and a quote that carries the inputs it was taken for (the form's current one only while they still match the screen) is `models/loan/matchedQuote.svelte.ts`.

### Types (`src/lib/types/`)

Core types: `BranchId` (0|1|2), `CollateralSymbol` (ETH|WSTETH|RETH), `Loan` and `TroveStatus`, position interfaces, governance types.

## Liquity V2 Protocol Architecture

Reference implementation in `submodules/bold/` (added as git submodule).

### Core Contracts

| Contract               | Purpose                                                               |
| ---------------------- | --------------------------------------------------------------------- |
| **TroveManager**       | Manages troves (CDPs), liquidations, interest rates, batch management |
| **BorrowerOperations** | User-facing: open/adjust/close troves, collateral deposits            |
| **StabilityPool**      | BOLD deposits for liquidation offsets, distributes collateral rewards |
| **SortedTroves**       | Doubly linked list of troves sorted by interest rate (descending)     |
| **ActivePool**         | Holds collateral and tracks BOLD debt for active troves               |
| **DefaultPool**        | Holds collateral/debt from liquidations pending redistribution        |
| **CollateralRegistry** | Coordinates up to 10 collateral branches, unified BOLD token          |
| **Governance**         | LQTY staking, voting power allocation to initiatives                  |

### Multi-Collateral Branch System

Each collateral type (ETH, wstETH, rETH) has its own complete contract ecosystem:

- Own TroveManager, BorrowerOperations, StabilityPool, SortedTroves, ActivePool, DefaultPool
- Per-branch parameters: CCR (150-160%), MCR (110-120%), liquidation penalties (5-20%)
- Single BOLD stablecoin issued across all branches

### Key Protocol Mechanics

**Troves**: Collateralized debt positions with individual interest rates (0.5%-250%). Each trove is an NFT. Troves can join "batches" for delegated rate management.

**Liquidations**: Two paths:

1. Stability Pool offset (5% penalty) - BOLD burned, collateral to depositors
2. Redistribution (10-20% penalty) - debt/collateral spread to remaining troves

**Hints**: SortedTroves insertions require "hints" (neighboring trove IDs) for O(1) insertion. Use HintHelpers contract for optimal hint calculation.

**Redemptions**: BOLD holders can redeem for collateral at face value minus fee. Redemptions affect lowest-rate troves first across all branches.

## Key Patterns

**Branch System**: Protocol has 3 collateral branches (ETH=0, WSTETH=1, RETH=2). Use `getBranchContract(branchId, contractName)` for branch-specific contracts.

**Contract Calls**: Read with wagmi's `readContract`/`readContracts`, using contracts from `getBranchContract` or `getProtocolContract`. Write with `sendChecked` (`#lib/transactions/write.ts`), never `writeContract` directly, and without a `chainId`: it pins the configured chain itself. It simulates the call first on the read config and signs through the wallet stack's config, so a revert comes back as a decoded error before the wallet prompts; wagmi 3's `writeContract` doesn't simulate. Show failures with `describeTxError`, not `error.message`.

**Store Access**: Import stores directly: `import { wallet, positions } from '#lib/stores/index.js'`. Access state via properties: `wallet.address`, `positions.loans`.

**Derived Resources**: A balance, fee preview or quote that a component loads from reactive inputs is a `DerivedResource` (`#lib/utils/reactive/derivedResource.svelte.js`), not a hand-written `$effect`. It handles debouncing, stale responses and failures (a failed read is loaded again after 5, 15 and 45 s, then every minute while the tab is visible, until one lands or the inputs change); read it as `.current`. Pass `invalidatedBy` (a `DataTag`) for a value a transaction changes, and it reads again after one does, for as long as its component lives. Wallet balances come from `walletBoldBalance` / `walletLqtyBalance` / `walletCollateralBalance` in `#lib/models/account/balances.svelte.js`, never a reader from `internals/`.

**Submitting a Form**: A form's submit is a `FlowAction` (`#lib/transactions/index.js`): `const submit = new FlowAction()`, then `await submit.run('deposit', () => txContext.startFlow(...))`, and the page shows `submit.error` in an Alert and disables its button on `submit.isSubmitting`. `run` never rejects (it logs, and sets `error` through `describeFlowStartError`) and only the newest run writes the state. Don't write an `isSubmitting` flag and a try/catch by hand. Where the submit button would be for a disconnected wallet, render `ConnectWalletButton` (`#lib/components/layout/index.js`).

**Starting a Flow**: `txContext.startFlow(request, openBorrowFlow, { onSuccess, review })` returns whether that flow completed (its own, not whichever one is on screen when it returns). `onSuccess` runs once the flow is confirmed, also through Retry: clear the form there, not after the `await`, since a failed or dismissed flow must leave the form as typed. Don't refresh data in it: the flow names what it changes (its `invalidates`), `txContext` calls `invalidate` (`utils/reactive/invalidation.ts`) when the flow succeeds, and whatever shows that kind of data has registered a refresh, so a page that forgets one can't leave the old figure on screen. A store registers with `onInvalidate(tag, refresh)` at the bottom of its module (reading again only what it holds), a component's `DerivedResource` or `CachedResource` with `invalidatedBy`, and a hand-written loader in an `$effect(() => onInvalidate(tag, load))`. `beforeInvalidate` drops a shared read first (`branchFigures`), so a refresh is never handed a read that began before the transaction. `onSuccess` receives a promise that settles once the refreshes have, for a callback that must see the new figures (`await refreshed`, as `VotingPanel` does before it re-seeds the votes). A route test lands a flow with `landFlow` (`tests/mocks/flowLanded.ts`). `review` is a list of rows the modal shows for a confirm-first summary (multiply and loan/leverage use it). One `TxModal` is mounted, in `AppShell`. An approval is for the exact amount the next step spends, never unlimited (`transactions/approvals.ts`). Whether the signer is a Safe is read by `isSafeAccount` inside `startFlow`; don't put Safe state back in the wallet store.

**Flow Steps**: A step whose request carries terms from a DEX quote or a redemption preview (a minimum out, a flash-loan size) is `quoteBound: true`: once its simulation reverts, retrying the same terms can't succeed, so the modal offers "Start again", not Retry. A flow for a request that names one of the user's own troves (rate, adjust, close, delegation, leverage: `OwnTroveRequest`) says `ownTrove: true` to `defineFlow`, which runs `assertTroveOwner` before any step is built, and one that forgets it fails `bun run check`: a stale trove on screen would otherwise turn into a transaction that funds someone else's position. The step builders (`getAdjustTroveSteps`, …) do not check, so a caller goes through the flow's `getSteps`.

**Showing Numbers**: Pass `Amount` / `TokenAmount` the raw bigint, with `units` (16 for a 1e18 fraction shown as a percent), never `Number(x) / 1e18` or `toFloat`: it formats exactly, shows dust as `<0.01` with every digit on hover, and null as "—". A preview of a change is an `UpdateBox` of `ValueUpdate` rows (before → after), whose risk badges are `brief`.

**Risk and Limits**: Liquidation risk has one scale, `getPositionRisk` and `toRiskBadgeLevel` in `internals/protocol/rules.ts` (LTV against 1/MCR), which a form reads through `assessPosition` (`models/loan/positionAssessment.ts`). The ratio floor of an operation is `getMinCollateralRatio(branchId, inBatch)`, which is MCR + BCR in a batch. A form whose operation BorrowerOperations gates on the branch's TCR (open, adjust, lever, close, a rate or batch change that charges a fee) calls `ccrRestrictionFor(operation, branchId, change)` (`models/loan/positionAssessment.ts`, which judges `ccrRestriction` in `internals/protocol/rules.ts` against the totals the safety-mode store last read) and disables its submit on a result: all bigint, the upfront fee counted as debt, unknown totals never block. Whether a loan can be levered, or closed from its collateral, is whether the leverage zapper is its receiver (`isLeverageZapperReceiver`), which the loan layout reads once and shares as `leverable` through `getLoanContext()`; the subgraph's `mightBeLeveraged` only says how the loan was opened, and stands in for a failed read.

**External Data**: JSON from a service goes through `fetchJson` (`utils/fetchJson.ts`: 10 s timeout, status check, validate hook); the governance API's `initiatives.json` through `fetchApiInitiatives`, shared for 30 s. A link from external data goes through `httpsUrl` (`utils/safeUrl.ts`), and an image from it is kept only on an origin the CSP's `img-src` lists (`internals/earn/airdropVaults.ts`). A background interval is `poll` (`utils/reactive/poll.ts`), which skips ticks on a hidden tab. The governance period comes from the clock (`governancePeriodAt`), not from a fetched snapshot; the voting-power share divides by all staked LQTY (`governance.totalStake`); the proxy address comes from `readUserProxyAddress`, never from `deriveUserProxyAddress` alone.

**Accessibility**: A control with no visible label passes `ariaLabel` (`Slider`, `Input`, `Checkbox`; `Slider` also `valueText`), a toggle `Button` passes `pressed`, and where a page shows two risks `RiskBadge` gets a `kind`. `Tabs` that switch what is shown below them take a `panelId` (`$props.id()`), and the element that shows it spreads `tabPanel(panelId, active)` (`ui/Tabs.svelte`), so no page writes the ids that link them. `Modal` makes the rest of the page inert itself.

**Typed Numbers**: Parse what users type with `parseDecimal` (amounts) and `parseRatePercent` (rates, percent to the 1e18 fraction) from `#lib/utils/decimal.js`, never `parseFloat` or `parseEther`. They are exact, accept ',' as the decimal separator, and return null for malformed text, which the form shows with `INVALID_NUMBER_MESSAGE`. Use `toFloat` only for display maths.

**Static Deployment**: The app ships as static files through `adapter-static`, with no server. The root `src/routes/+layout.ts` sets `ssr = false`, `prerender = true` and `trailingSlash = 'always'`. Because of the trailing-slash setting, a pathname passed to `resolve()` or used as a `TxFlowLink.path` ends in a slash (`resolve('loan/close/')`), and the dashboard is `'/'`; the typed `Path` rejects other forms. A route with a parameter lists its pages in an `entries()` export in its `+page.ts`. To tell which page is showing, compare `page.route.id`, not `page.url.pathname`: on an IPFS gateway the pathname starts with `/ipfs/<cid>`. See the README's Deploying section.

**Buttons**: Every raw `<button>` in a `.svelte` file has a `type`: without one it submits the form around it, and the collateral picker, the tabs and a modal's close button once started a flow that way. `ui/Button` defaults to `type="button"`. `tests/unit/architecture/buttonTypes.test.ts` fails on a bare `<button>`.

**Layers**: Which `src/lib` directory may import which is the table in `tests/unit/architecture/layers.test.ts`, read bottom up (`utils` imports no other directory; `internals/web3` only `internals/abi`, `types` and `utils`; `internals/protocol` only `types` and `utils` (`protocol.test.ts` also fails on a package but viem, a Svelte module or a `fetch`), and every other `internals/<name>` is a layer of its own that imports `internals/protocol`, never the reverse; `stores`, `transactions` and `models` sit above them; `components` have a row in it too (`models`, `stores`, `transactions`, `types`, `utils`, and no `internals/<name>`: `internals.test.ts` says the same of the routes), and a table of their own for their subdirectories: `ui` imports nothing but itself, `display` only `ui`). The test fails on an import outside the table, and on an allowed edge nothing uses, so adding a directory or an edge is a deliberate edit of the table. The reason it exists: `transactions/index.ts` re-exports `txContext`, which imports the stores, so a domain module importing that barrel would close a cycle. Keep a shared helper in the lowest directory that can hold it (`internals/troves/troveData.ts` is not in `transactions/` for that reason).

**Imports**: `src/lib` is reached through the `#lib` subpath import declared in `package.json` (SvelteKit 3 no longer provides `$lib`). Specifiers need the full file path with extension (`#lib/internals/protocol/rules.js`, `#lib/stores/index.js`), relative ones too (`./chainIndex.js`; `./wallet.svelte.js` for a runes module), which `tests/unit/architecture/imports.test.ts` enforces. `src/config` is the exception: Node reads it as well, so it names `.ts`. Kit configuration lives in the `sveltekit()` plugin options in `vite.config.ts`; there is no `svelte.config.js`. Public env vars are declared in `src/env.ts` and imported from `$app/env/public`. `__BUILD_INFO__` (version, app commit, the submodule's pinned contracts commit) is inlined by `vite.config.ts` from `src/config/buildInfo.ts`; `vitest.config.ts` defines a fixed one for tests.

## Testing

Uses vitest with jsdom. `tests/unit/` mirrors `src/lib` by directory, loosely (`tests/unit/architecture/` holds the repo-wide guards: layers, imports, branch registry, button types, icons, grid tracks, status colours, and type declarations: a type is exported when a second file uses it, and declared when it is named twice, else it is written where it is used). `tests/components/` mirrors `src/lib/components`, with the route tests under `tests/components/routes/` named by page. `tests/integration/` is flat, by topic: `<flow>-flow.test.ts` runs a flow's steps with mocked contract calls, `<store>-store.test.ts` drives a store, `txContext-*.test.ts` the transaction context. Mocks in `tests/mocks/` for SvelteKit modules (`$app/state`, `$app/navigation`, `$app/paths`, `$app/env/public`), aliased in `vitest.config.ts`.

Flow tests stub the contract getters and `sendChecked`, but not the ABIs: `tests/mocks/realAbis.ts` hands back the real ABI (`internals/web3/abis.ts`, which loads without the build's addresses) under placeholder addresses and encodes every mocked write against it, so a wrong function name, argument count or type fails the test. A route test that replaces `#lib/stores/index.js` types the replacement with `StoresMock` (`tests/mocks/storesMock.ts`), so a member that doesn't exist, or a renamed one, fails `bun run check` instead of mocking nothing. `tsconfig.json` has `noUnusedLocals` and `noUnusedParameters` on (dead code fails `bun run check`) and `noUncheckedIndexedAccess`: `xs[i]` is `T | undefined`, so `src` handles the gap (`?.`, a guard, `.at(-1)`, or looping with `.entries()` over the list the index came from) and a read batch whose result is missing counts as a failed read; a `!` is for tests, where a missing element fails the test anyway.

A component test that needs a reactive store mock imports `tests/mocks/reactiveState.svelte.ts` after `vi.resetModules()`. A test that imports the real troves store mocks `#lib/internals/troves/chainIndex.js`: a subgraph error falls back on the chain-only finder, which would make real RPC calls. A route test imports `flushSync` before `vi.resetModules()`, so it flushes another Svelte runtime than the page's: wait with `vi.waitFor` after an input event instead. A `/loan` tab's route test mounts the page through `tests/mocks/LoanContextHost.svelte`, which sets the context the layout would (`createContext` in `routes/loan/+layout.svelte`, whose key is private). Fixtures that depend on the clock stay off display boundaries (a cooldown shown in whole days flips a second after "exactly a day ago").

A new test must be able to fail: prove it by breaking the code it covers and watching it fail, and don't write tests that echo a constant or a label.

Browser tests live in `tests/e2e/` (`*.e2e.ts`, Playwright, `bun run e2e` after `bun run build`). They run every test at the root and under `/ipfs/bafytest/` against the `.env` RPC; `fixtures.ts` holds the EIP-6963 test wallet (records transactions, never sends; signs typed data with a local key when given one), `overrideState` (state overrides on every `eth_call`, and overridden `eth_getBalance` answers) and the `watched` page, which fails a test on an uncaught error or a CSP violation.

`tests/codecept/journeys/` holds the feature scenarios (`*_test.ts`, `bun run codecept` and `codecept:ipfs`), and nothing else is run: each is a whole journey that starts where a person starts (the dashboard) and moves only by clicking what the page shows, with a deep link as a separate, labelled entry-point scenario, never a page opened with `I.amOnPage` to assert one state. `journeys/lookaround/` holds the read-only tours, one per kind of visitor (no wallet, a Safe): every page of the top navigation and one level into each, pressing nothing that starts a transaction, and the shell around the pages (the wallet menu, About and the Data sources modal, the gateway warning on the `/ipfs/` copy, the bottom bar on a phone, and the banners for a branch in Safety Mode, the RPC down and the subgraph down). The no-wallet tours touch nothing wallet-related: no `haveTestWallet`, no Connect button, no wallet modal, no looked-up account. The Safe tour connects as a real mainnet Safe that holds a loan on each branch (`lookaround/accounts.ts` says how it was found and how to replace it), so it asserts what a page is made of, never an amount; the app tells a Safe from another account only when a transaction starts, so the tour differs from an ordinary account's by the data alone. `codecept.conf.ts` (the same static server and system Chrome as the Playwright tier, `E2E_PREFIX` for the gateway copy). `helpers/AppHelper.ts` adds the steps `I.haveTestWallet({ ethBalance, branchUnderCcr, branchAboveCcr, address })` (a fresh key, or the `address` of an existing account, on a chain with that state, via `tests/e2e/wallet.ts`, which both tiers share; `branchAboveCcr` keeps a branch clear of Safety Mode whatever mainnet says, for a test of a form, and a Playwright test spreads the same `branchAboveCcr(id)` into `overrideState`), `I.haveChainState({ branchUnderCcr, branchAboveCcr })` (the same state and no wallet), `I.haveDataSourceDown('rpc' | 'subgraph')` (every request to it fails), `I.chooseTestWalletInModal` (after the person pressed a Connect button), `I.waitForButtonEnabled/Disabled(name)`, `I.waitForRowText(row, text)`, `I.waitForFigure(label, pattern)`, `I.waitForSentTransactions(n)`, `I.seeWalletNotAsked` (what the wallet was asked for: n transactions, or no transaction and no signature) and `I.seeNoPageErrors` (every file runs it from `After`: no uncaught error, no CSP violation). Find a field by its label (`I.fillField('Borrow BOLD', …)`) and a button by its name, never by its position among the page's inputs. Don't pass `locate(...)` or any XPath to Codecept's `waitForEnabled/Disabled/Value/Visible`: they `eval` it in the page, which the CSP forbids. Code that Playwright serializes into the page must not rely on tsx: it adds a `__name` helper the page lacks (`installTestWallet` defines one). `.mcp.json` registers the CodeceptJS MCP server (`codeceptjs`): drive the built app with `start_browser`, `run_code` (`I.*` code) and `snapshot` instead of guessing at the page, and open pages with a leading slash (`I.amOnPage('/earn/')`).

## Environment

Copy `.env.example` to `.env`; it carries the Ethereum mainnet chain config and contract addresses. A variable `src/env.ts` declares without a default must be defined or the build stops with `env_invalid`, but a value may be empty, and two are empty in the example: `PUBLIC_WALLET_CONNECT_PROJECT_ID` (empty, reads work but AppKit isn't created, so no wallet can connect, and the read fallback to WalletConnect's RPC is off) and `PUBLIC_SUBGRAPH_URL` (empty, the app runs on chain reads and a banner says the data is degraded). The example sets `PUBLIC_CHAIN_RPC_URL` to `https://0xrpc.io/eth`; left empty, the build reads through `https://ethereum-rpc.publicnode.com`. The README's Deploying section lists which values are compiled in and which `_app/env.js` supplies at runtime. The toolchain (Bun 1.4.2 or newer; Node 22.22.2 or newer on 22, 24.15.0 or newer on 24, or 26 and up) is in `package.json` `engines`, which `.npmrc`'s `engine-strict` enforces.

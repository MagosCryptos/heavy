# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Project Overview

Heavy is a reimagined frontend for the BOLD stablecoin protocol (Liquity V2), built with SvelteKit 3 (Svelte 5), TypeScript, and Viem. It enables users to interact with lending, borrowing, staking, and governance features on Ethereum mainnet.

The original Liquity V2 protocol source code (liquity/bold) is mounted as a git submodule at `submodules/bold/` for reference.

Development plans are stored in `.claude/plans/` directory (gitignored, so local only). Open work is tracked in `.claude/plans/backlog-2026-10.md`.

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
bun run test:run -- tests/unit/transactions/hints.test.ts  # Run single test file
bun run e2e          # Browser tests against build/ (Playwright; run bun run build first)
```

## Architecture

### State Management (`src/lib/stores/`)

Uses Svelte 5 runes with class-based stores. Each store is a singleton class using `$state` and `$derived` runes:

- `wallet.svelte.ts` - Connection state via wagmi
- `positions.svelte.ts` - User's earn/loan/stake positions
- `troves.svelte.ts` - User's trove (loan) data
- `pools.svelte.ts` - Stability pool stats per branch
- `governance.svelte.ts` - Voting power and initiatives
- `sbold.svelte.ts` - SBOLD vault position and stats
- `liquityStats.svelte.ts` - Liquity Stats API data (APRs, TVL)
- `prices.svelte.ts` - Token prices
- `stats.svelte.ts` - Protocol-wide statistics
- `delegates.svelte.ts` - Known delegates information
- `shutdown.svelte.ts` - Per-branch shutdown detection (`TroveManager.shutdownTime`)
- `safetyMode.svelte.ts` - Per-branch TCR vs CCR (recovery-mode) detection
- `rpcHealth.svelte.ts` / `subgraphHealth.svelte.ts` - Data-source health behind the RPC/subgraph-down banners
- `legacy.svelte.ts` - The connected account's V2-Legacy positions, behind the legacy banner and `/legacy`

A store that holds the connected account's data registers how to drop it where it is created (`registerAccountStore` in `accountStores.ts`), so `clearAccountData` empties it on an account change; `tests/unit/stores/accountStores.test.ts` fails for a store with a `clear` that did not.

### Transaction System (`src/lib/transactions/`)

Multi-step transaction flows with approval handling:

- `types.ts` - Request/response types for all flows (borrow, repay, stake, etc.)
- `context.svelte.ts` - Global transaction state manager
- `flows/` - Flow definitions: `openBorrow`, `adjustTrove`, `closeTrove`, `earnDeposit`, `earnWithdraw`, `stake`, `leverage`, `governance`, `sbold`, etc.
- `hints.ts` - Sorted trove hint calculations for insertions
- `approvals.ts` - ERC20 approval checking/execution
- `permit.ts` - EIP-2612 permit signing. Staking LQTY from a plain account (no code, or an EIP-7702 delegation: `isPlainAccount` in `web3/safe.ts`) is one "Sign & stake" step, `depositLQTYViaPermit`; other accounts, and a wallet whose signature LQTY can't check, deploy the proxy, approve and stake

### Web3 Layer (`src/lib/web3/`)

- `appkit.ts` - The wallet stack: AppKit, its wagmi adapter (whose config holds the connection), WalletConnect and the Coinbase/Base SDKs. Never import it statically: `walletStack.ts` loads it on demand (on Connect, or at startup for a remembered connection)
- `contracts.ts` - Contract getters with typed ABIs: `getBranchContract(branchId, 'TroveManager')`, `getProtocolContract('Governance')`
- `config.ts` - Chain configuration from env vars, and `wagmiConfig`: the plain config every read, simulation and receipt wait uses (no connectors, no storage)
- `env.ts` - Branch configs (ETH/WSTETH/RETH) and protocol contract addresses
- `balances.ts` - Wallet balance readers (BOLD, LQTY, collateral)
- `safe.ts` - Safe detection from the chain (`isSafeAccount`, read by `txContext.startFlow`), and the Safe Transaction Service client that follows a Safe's proposals. Without `PUBLIC_SAFE_API_URL`, a Safe's transactions are refused
- `dataSourceOverride.ts` - A user's own RPC and subgraph from the Data sources modal (opened from About, or the RPC-down banner), kept in localStorage and applied at load (`CHAIN_CONFIG.rpcUrl`, the graphql client). An RPC must be on the hosts in `src/config/rpcAllowList.ts`, which the CSP allows too, and serve this chain; a subgraph must share the configured one's origin

### Data Fetching (`src/lib/graphql/`)

GraphQL client for The Graph subgraph queries. Protocol data fetched via `graphql-request`.

### Components (`src/lib/components/`)

- `ui/` - Base components (Button, Input, Modal, Tabs, Slider, etc.)
- `forms/` - Form inputs (AmountInput, CollateralSelector, InterestRateField)
- `layout/` - App shell (TopBar, BottomBar, Screen), and the footer's About modal: the build, its data sources and every configured contract, with URLs shown and copied by origin only (`#lib/about/environment.ts`), since they carry API keys
- `display/` - Data display (Amount, TokenAmount, StatCard, PositionCard)
- `transactions/` - Transaction UI (TxModal, TxStepList)
- `governance/` - Voting components
- `delegation/` - Batch manager delegation
- `banners/` - Shutdown, safety-mode, redemption-shielded and data-source banners
- `redemption/`, `stake/` - Redeem trove selection, stake action form

### Routes (`src/routes/`)

SvelteKit file-based routing:

- `/` - Dashboard with protocol stats
- `/borrow/[collateral]` - Open new loan (`eth`, `wsteth`, `reth`)
- `/loan` - Manage existing loan, picked by query params (`?coll=&trove=` or `?id=`); tabs `/loan/colldebt`, `/loan/rate`, `/loan/leverage`, `/loan/close`
- `/earn` - Stability pool overview; `/earn/[pool]` deposit/withdraw/claim; `/earn/sbold` SBOLD vault
- `/stake` - LQTY staking hub; `/stake/stake`, `/stake/unstake`, `/stake/claim`, `/stake/vote`, `/stake/bribes`
- `/multiply/[collateral]` - Leveraged positions
- `/redeem` - BOLD redemptions; `/redeem/shutdown` urgent redemption on a shut-down branch
- `/account` - Balances and every position of the connected wallet, or of any account named by `?address=`; read through per-address readers (`readAccountTroves`, `readEarnPositions`, `readGovernanceUserState`), never the account stores
- `/legacy` - V2-Legacy positions (the first V2 deployment): close loans, withdraw deposits, unstake LQTY; reached from its banner, not the nav
- `/transactions` - Current flow status (not linked from nav)

### Contract ABIs (`src/lib/abi/`)

TypeScript ABI definitions for all Liquity V2 contracts.

### SBOLD Utilities (`src/lib/sbold/`)

SBOLD vault integration (K3 Capital managed auto-compounding vault):

- Position fetching and stats
- Deposit/redeem previews
- Weighted APR calculation across stability pools

A read returns null only when sBOLD is off (`PUBLIC_CONTRACT_SBOLD` unset); a failed read throws. The `sbold` store keeps the last figures it read and sets `positionError`/`statsError`, and a figure it hasn't read is null, never a stand-in such as a rate of 1.

### Chain-only Trove Listing (`src/lib/troves/`)

When the subgraph fails, the `troves` store lists the account's troves from the chain (`chainIndex.ts`: owner-index scan, then a sorted-list scan if the TroveNFT balance isn't accounted for) and sets `source: 'chain'` and `unlistedCount`. `lookup.ts` finds a trove by a typed id; only one the account holds is added.

### Legacy (`src/lib/legacy/`, `src/config/legacy.ts`)

V2-Legacy is the first V2 deployment, with its own BOLD, governance and branches; its addresses are in `src/config/legacy.ts`, pinned against the submodule. `positions.ts` reads an account's troves (enumerated on chain), deposits and stake, and gives each trove its close route: the zapper that is its remove manager, BorrowerOperations when it has none, or a refusal (unknown manager, or a branch's last trove, which the protocol won't close before shutdown). `flows/legacy.ts` closes, withdraws and unstakes. `v1.ts` reads what an account still has in Liquity V1, for two info banners. `PUBLIC_LEGACY_CHECK=false` turns the legacy check off.

### Leverage Utilities (`src/lib/leverage/`)

Leverage/multiply position calculations and helpers.

### Types (`src/lib/types/`)

Core types: `BranchId` (0|1|2), `CollateralSymbol` (ETH|WSTETH|RETH), position interfaces, governance types.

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

**Async Values**: A balance, fee preview or quote that a component loads from reactive inputs is an `AsyncValue` (`#lib/utils/asyncValue.svelte.js`), not a hand-written `$effect`. It handles debouncing, stale responses and failures; read it as `.current`. Wallet balances come from `readBoldBalance` / `readLqtyBalance` / `readCollateralBalance` in `#lib/web3/index.js`.

**Typed Numbers**: Parse what users type with `parseDecimal` (amounts) and `parseRatePercent` (rates, percent to the 1e18 fraction) from `#lib/utils/decimal.js`, never `parseFloat` or `parseEther`. They are exact, accept ',' as the decimal separator, and return null for malformed text, which the form shows with `INVALID_NUMBER_MESSAGE`. Use `toFloat` only for display maths.

**Static Deployment**: The app ships as static files through `adapter-static`, with no server. The root `src/routes/+layout.ts` sets `ssr = false`, `prerender = true` and `trailingSlash = 'always'`. Because of the trailing-slash setting, a pathname passed to `resolve()` or used as a `TxFlowLink.path` ends in a slash (`resolve('loan/close/')`), and the dashboard is `'/'`; the typed `Path` rejects other forms. A route with a parameter lists its pages in an `entries()` export in its `+page.ts`. To tell which page is showing, compare `page.route.id`, not `page.url.pathname`: on an IPFS gateway the pathname starts with `/ipfs/<cid>`. See the README's Deploying section.

**Imports**: `src/lib` is reached through the `#lib` subpath import declared in `package.json` (SvelteKit 3 no longer provides `$lib`). Specifiers need the full file path with extension (`#lib/utils/risk.js`, `#lib/stores/index.js`), relative ones too (`./chainIndex.js`; `./wallet.svelte.js` for a runes module), which `tests/unit/architecture/imports.test.ts` enforces. `src/config` is the exception: Node reads it as well, so it names `.ts`. Kit configuration lives in the `sveltekit()` plugin options in `vite.config.ts`; there is no `svelte.config.js`. Public env vars are declared in `src/env.ts` and imported from `$app/env/public`. `__BUILD_INFO__` (version, app commit, the submodule's pinned contracts commit) is inlined by `vite.config.ts` from `src/config/buildInfo.ts`; `vitest.config.ts` defines a fixed one for tests.

## Testing

Tests in `tests/` mirror src structure. Uses vitest with jsdom. Mocks in `tests/mocks/` for SvelteKit modules (`$app/state`, `$app/navigation`, `$app/paths`, `$app/env/public`), aliased in `vitest.config.ts`.

Browser tests live in `tests/e2e/` (`*.e2e.ts`, Playwright, `bun run e2e` after `bun run build`). They run every test at the root and under `/ipfs/bafytest/` against the `.env` RPC; `fixtures.ts` holds the EIP-6963 test wallet (records transactions, never sends; signs typed data with a local key when given one), `overrideState` (state overrides on every `eth_call`, and overridden `eth_getBalance` answers) and the `watched` page, which fails a test on an uncaught error or a CSP violation.

## Environment

Copy `.env.example` to `.env`. Required: `PUBLIC_WALLET_CONNECT_PROJECT_ID`. Chain config and contract addresses are preconfigured for Ethereum mainnet.

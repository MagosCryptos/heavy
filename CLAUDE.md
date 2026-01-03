# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Project Overview

Rebold is a DeFi frontend for the Liquity V2 protocol built with SvelteKit 5, TypeScript, and Viem. It enables users to interact with lending, borrowing, staking, and governance features on Ethereum mainnet.

## Commands

```bash
# Development
bun install          # Install dependencies
bun run dev          # Start dev server (port 5173)
bun run build        # Production build
bun run preview      # Preview production build

# Type checking
bun run check        # Run svelte-check once
bun run check:watch  # Run svelte-check in watch mode

# Testing
bun run test         # Run vitest in watch mode
bun run test:run     # Run tests once
bun run test:run -- tests/unit/transactions/hints.test.ts  # Run single test file
```

## Architecture

### State Management (`src/lib/stores/`)
Uses Svelte 5 runes with class-based stores. Each store is a singleton class using `$state` and `$derived` runes:
- `wallet.svelte.ts` - Connection state via wagmi
- `positions.svelte.ts` - User's earn/loan/stake positions
- `troves.svelte.ts` - User's trove (loan) data
- `pools.svelte.ts` - Stability pool stats per branch
- `governance.svelte.ts` - Voting power and initiatives

### Transaction System (`src/lib/transactions/`)
Multi-step transaction flows with approval handling:
- `types.ts` - Request/response types for all flows (borrow, repay, stake, etc.)
- `context.svelte.ts` - Global transaction state manager
- `flows/` - Flow definitions: `openBorrow`, `adjustTrove`, `closeTrove`, `earnDeposit`, `earnWithdraw`, `stake`, `leverage`, `governance`, etc.
- `hints.ts` - Sorted trove hint calculations for insertions
- `approvals.ts` - ERC20 approval checking/execution

### Web3 Layer (`src/lib/web3/`)
- `appkit.ts` - WalletConnect/Reown modal integration
- `contracts.ts` - Contract getters with typed ABIs: `getBranchContract(branchId, 'TroveManager')`, `getProtocolContract('Governance')`
- `config.ts` - Chain configuration from env vars
- `env.ts` - Branch configs (ETH/WSTETH/RETH) and protocol contract addresses

### Data Fetching (`src/lib/graphql/`)
GraphQL client for The Graph subgraph queries. Protocol data fetched via `graphql-request`.

### Components (`src/lib/components/`)
- `ui/` - Base components (Button, Input, Modal, Tabs, Slider, etc.)
- `forms/` - Form inputs (AmountInput, CollateralSelector, InterestRateField)
- `layout/` - App shell (TopBar, BottomBar, Screen)
- `display/` - Data display (Amount, TokenAmount, StatCard, PositionCard)
- `transactions/` - Transaction UI (TxModal, TxStepList)
- `governance/` - Voting components
- `delegation/` - Batch manager delegation

### Routes (`src/routes/`)
SvelteKit file-based routing:
- `/` - Dashboard with protocol stats
- `/borrow` - Open new loan
- `/loan/[id]` - Manage existing loan
- `/earn` - Stability pool deposits
- `/stake` - LQTY staking
- `/multiply` - Leveraged positions
- `/redeem` - BOLD redemptions
- `/account` - User portfolio

### Contract ABIs (`src/lib/abi/`)
TypeScript ABI definitions for all Liquity V2 contracts.

### Types (`src/lib/types/`)
Core types: `BranchId` (0|1|2), `CollateralSymbol` (ETH|WSTETH|RETH), position interfaces, governance types.

## Key Patterns

**Branch System**: Protocol has 3 collateral branches (ETH=0, WSTETH=1, RETH=2). Use `getBranchContract(branchId, contractName)` for branch-specific contracts.

**Contract Calls**: Use viem's `readContract`/`writeContract` with contracts from `getBranchContract` or `getProtocolContract`.

**Store Access**: Import stores directly: `import { wallet, positions } from '$lib/stores'`. Access state via properties: `wallet.address`, `positions.loans`.

## Testing

Tests in `tests/` mirror src structure. Uses vitest with jsdom. Mocks in `tests/mocks/` for SvelteKit modules (`$app/stores`, `$env/static/public`).

## Environment

Copy `.env.example` to `.env`. Required: `PUBLIC_WALLET_CONNECT_PROJECT_ID`. Chain config and contract addresses are preconfigured for Ethereum mainnet.

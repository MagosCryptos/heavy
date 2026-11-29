# Decisions

Things that look like bugs or gaps and are not: the choice was made, and a review or a new contributor shouldn't "fix" them. Each says where the code is and why. Change one only with the reason in hand, and update this file.

## Protocol values

- **MCR and BCR are hardcoded** in `src/lib/internals/protocol/rules.ts`. They are immutable on-chain and match `Constants.sol` in the pinned protocol source. CCR is not hardcoded: safety mode and the forms' CCR rules read it from the chain. If it ever matters, `BorrowerOperations.MCR()` and `BCR()` are public reads.
- **`maxUpfrontFee` is `maxUint256`** on borrow, multiply, update loan and leverage. That is parity with the reference UI; the review found no profitable attack. The rate and batch flows cap it at the predicted fee plus headroom (`withFeeHeadroom`).
- **Debt in front and the average rate are approximations** from 0.1% rate brackets (`src/lib/stores/stats.svelte.ts`). The `DebtInFrontHelper` precision is deferred; its ABI exists but isn't registered.
- **The governance epoch is `currentEpoch - 1`**, not fetched from `latest_completed_epoch.json`.
- **`/redeem` values collateral at the market price** (`fetchPrice`), not the redemption price (`fetchRedemptionPrice`), which overstates what the redeemer gets by tens of basis points at most (rETH most; ETH not at all). There is no profit/loss row.
- **The governance cutoff and bribe-claim epoch rules** were checked only against the reference frontend: the V2-gov source isn't in the submodule.

## Data and sources

- **There is no keyless BOLD subgraph.** The gateway key is compiled into the client bundle by design. Whether to restrict it to domains is the operator's call (`.env.example` says how); reviews shouldn't flag it.
- **A custom RPC or subgraph** (the Data sources modal) is limited to the hosts the CSP allows, and a subgraph to the app's own subgraph id (`src/lib/internals/web3/dataSourceOverride.ts`). None applies on a shared IPFS gateway path, and a stored RPC is checked against the chain at boot. Transactions re-read chain data, so a wrong subgraph can mislead a display, not a signature.
- **The RPC-down banner shows after a single failed poll**, by design.
- **Prices, Safety Mode, shutdown and RPC health are read once a block** (`BLOCK_TIME_MS` in `src/lib/utils/timing.ts`), the pools every five: a visible tab makes about 30 requests a minute instead of 20 (a hidden one none). Prices feed every form's risk and Safety Mode holds back a submit, so they were not left at 30 s, which matched nothing the chain does; slowing them to five blocks would save requests, at the cost of staler figures.
- **The wallet address goes to the governance API in a URL path** (`/allocation/user/<address>.json`), with the subgraph as the fallback. The About modal lists every service that receives it.
- **A Safe's transactions are refused** without `PUBLIC_SAFE_API_URL`: nothing could follow its proposals to the transaction that executes them.

## Security posture

- **WalletConnect and Coinbase/Base SDK telemetry stay on.** The CSP allows `pulse.walletconnect.org` and `cca-lite.coinbase.com` and hashes the SDKs' inline telemetry script (`src/config/csp.ts`). Keep those when tightening it.
- **The CSP keeps `style-src 'unsafe-inline'`.** With `'self'` alone, Kit's page shell, Svelte's style attributes and AppKit's injected `<style>` elements broke the wallet modal. Scripts stay strict.
- **No VPN detection or sanctions blocking** (the reference UI's `Blocking` component). Don't port it as a parity gap.
- **The Safe poll has no timeout.** A Safe transaction can wait on its other signers for as long as it takes.

## Forms and flows

- **Mixed-direction Update Loan** (deposit and repay, or withdraw and borrow, in one step) isn't offered. The tabs pair directions (Add means add collateral and borrow, Remove means withdraw and repay), so the "Deposit & Repay" and "Withdraw & Borrow" labels in `src/lib/transactions/flows/adjustTrove.ts` are unreachable. A product gap, not a bug.
- **A step bound to a quote can't be retried** (`quoteBound`): the quote has moved, so the flow offers "Start again". Retrying the old request could sign a stale quote.
- **Cancel stays disabled while the wallet is asked**; the modal says what to do if no prompt appears. Dismissing early risks an untracked transaction if the wallet signs later.
- **"1,000" is read as one** (a comma or a dot followed by three digits), and the form shows the value it parsed ("Reads as 1 WETH"). Rejecting it was the alternative.
- **The minimum debt of a new loan is checked on the borrow amount alone** (`meetsMinDebt` in `src/lib/models/loan/positionChecks.ts`, used by borrow and multiply): at least 2000 BOLD. The contract checks borrow plus the upfront fee (`BorrowerOperations.sol`, `_requireAtLeastMinDebt(entireDebt)`), so it would accept a borrow a little under 2000. The UI is stricter by the fee, a few BOLD at most, and that never makes a transaction revert. Exact parity would put the fee preview into the gate.
- **The app keeps no record of the transactions it sent.** A flow lives in memory (`src/lib/transactions/context.svelte.ts`), so a reload drops the modal, never the transaction: the chain and the wallet hold that, and a page can't ask a wallet for its queue (EIP-1193 has no such method). What stands in is the account's nonce, `pending` against `latest` (`src/lib/internals/web3/waitingTransactions.ts`), with what the readings have shown kept per account: a node a block behind, or one whose mempool lacks a stuck transaction, can't then start a hold or end one early, and a transaction dropped from every mempool is counted until the page reloads or its nonce is mined, which errs toward asking first. A flow is held while the account has transactions waiting (Send anyway, or Cancel; if they land first, it ends with Start again, since its steps were built before them), a banner says so once an account connects, and leaving the page while a step is in flight asks first (`TxModal`'s `beforeunload`). The nonce misses a transaction sent through a private relay (MetaMask Smart Transactions, Flashbots Protect, MEV Blocker) until it is mined, and can't see a smart account's (a bundler holds it) or a Safe's (the Safe Transaction Service does). Storing flows, as the reference UI does in localStorage, was the alternative: it resumes a request built from figures that may no longer hold, and on a shared IPFS gateway path another site can write what it stores.
- **A write from a plain account is sent with gas over its estimate**: the larger of 100k and a quarter, at least 500k for one that moves votes (`sendChecked` in `src/lib/transactions/write.ts`). Its gas can grow between the wallet's estimate and its block: on mainnet (2026-11-28, wstETH branch) a rate change cost 267k with exact hints, 29k more for each trove inserted next to its place meanwhile, and 381k more once both its neighbours had moved. The wallets don't cover that: MetaMask adds nothing on a custom RPC and half on its own (its live `confirmations_gas_buffer` flag), and the Rainbow extension sends a dapp's request at the bare estimate. A Safe or another contract account gets no gas from the app, since its own service works it out, and a failed estimate (after a passing simulation) leaves it to the wallet.
- **Unknown renders "—", never 0.** A read that failed throws, and the store keeps its last good value plus an error field.

## Tooling and scope

- **No ESLint.** `svelte-check` and strict TypeScript cover most of it; `bun run lint` is Prettier only.
- **No dark mode and no i18n.**
- **The brand colours** white on `--color-primary` (4.33:1) and `--color-content-alt2` (3.26:1) miss WCAG AA; they are a design call, left alone. Status text uses the darker `--color-*-text` tokens (`tests/unit/architecture/statusColors.test.ts`).
- **No remote and no CI yet.** `bun run verify` is the gate until there is one.
- **Journeys run on Sepolia, not mainnet** (the user's decision, 2026-11-28). A journey may not act as a real mainnet account or lean on mainnet's state: `tests/codecept/sepolia/` runs a Sepolia build of the same code against upstream's Sepolia deployment, as an account the repo makes there itself (`bun run sepolia:fixtures`). Since 2026-11-29 nothing runs a journey on mainnet (the user's demand): `codecept.conf.ts` serves the Sepolia build and runs `sepolia/` only. Every journey but the Safe tour is on Sepolia, the held-loan ones connected read-only as Sepolia accounts that hold the loans, as the mainnet ones were as mainnet accounts (nothing is funded for them); `tests/codecept/journeys/` keeps the Safe tour, since no Safe on Sepolia holds a loan. sBOLD isn't deployed on Sepolia (and its mainnet vault is paused), so it has no journey.
- **`js-yaml` 4.3.2 is a dev dependency nothing here imports.** CodeceptJS (4.2.5, and 4.2.6 too) imports `js-yaml` in `lib/aria.js` without declaring it, so it gets the hoisted copy, which mocha 12 makes 5.x, and 5.x's ESM build has no default export: the CodeceptJS MCP server (`.mcp.json`) died at start with "does not provide an export named 'default'", while test runs, which don't load `aria.js`, kept passing. The pin puts 4.3.2 at the top of `node_modules`; mocha keeps its own 5.x. Drop it once CodeceptJS declares the dependency or changes the import.

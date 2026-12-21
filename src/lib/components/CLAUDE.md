# Components (`src/lib/components/`)

- `ui/` - Base components (Button, Input, Modal, Tabs, Slider, etc.), `RetryButton`, a failure's Retry, which says "Retrying…" while what failed is read again (its alert stays up meanwhile), and `CopiedNotice`, what a copy button says after a click (copied, for two seconds; a refused copy is logged and shows nothing). `Icon` draws every icon: a new inline `<svg>` elsewhere fails `tests/unit/architecture/icons.test.ts`
- `forms/` - Form inputs (AmountInput, CollateralSelector, InterestRateField), and the two gates a form shows above its button: `RiskAcknowledgment` (liquidation risk) and `SwapLossNotice` (what a leverage swap gives up against the oracle, with its acceptance, from the form's `SwapCheck`); `WayBackNotice` warns, with nothing to accept, when the collateral an open or a lever up buys could not be sold back near its oracle value. The models behind the forms are in `src/lib/state/`, beside their topic's state object (`loans/`, `redeem/`, `governance/`)
- `layout/` - App shell (AppShell, TopBar, BottomBar, Screen, WalletMenu, ConnectWalletButton, FramedNotice, which replaces the app inside another site's frame), the Data sources modal (DataSourcesModal), and the footer's About modal: the build, its data sources, the services that receive the wallet address, and every configured contract, with URLs shown and copied by origin only (`#lib/state/deployment/environment.ts`), since they carry API keys
- `display/` - Data display (Amount, TokenAmount, PositionCard, RiskBadge). `StatCard` is the label-and-value card; it was drawn on three pages before
- `transactions/` - Transaction UI: `TxModal`, which shows the flow the flow context holds (`getFlowContext()`), and `TxStepList`
- `governance/` - Voting components
- `delegation/` - Batch manager delegation
- `banners/` - Shutdown, safety-mode, oracle-failure, redemption-shielded, data-source, IPFS-path, waiting-transactions, legacy and Liquity V1 banners
- `loans/` - `ChainListedLoans`, shown when loans came from the chain because the subgraph failed or is behind it, with a field to add a missing one by id
- `earn/`, `redemption/`, `stake/` - Load-failure alerts, redeem trove selection, stake action form

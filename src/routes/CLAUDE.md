# Routes (`src/routes/`)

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

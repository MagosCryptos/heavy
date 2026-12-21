# SBOLD Utilities (`src/lib/internals/sbold/vault.ts`)

SBOLD vault integration (K3 Capital managed auto-compounding vault):

- Position fetching and stats. A position's `boldValue` is the vault's valuation of the shares (`convertToAssets`), never `maxWithdraw`: that is what the vault would pay right now, 0 while it is paused or holds more unswapped collateral than its limit, and it showed a holder 0.00 BOLD. `redeemable` (`maxRedeem`) is the shares the vault would redeem now: the balance in a vault that pays out, which is how the sBOLD page tells one that holds back, and what it holds a redemption to
- Whether the vault is closed (`closed`, read as its `maxDeposit` being 0): it takes no deposits and pays nothing out while it is paused, while it holds more unswapped collateral than its limit, or while it can't price that collateral. K3's has been paused on mainnet since 2026-11-28 at the latest. The page says so and offers neither, and the deposit recipe asks once more before it asks for an approval. The previews answer whatever the state
- Deposit/redeem previews
- Weighted APR across stability pools: each pool's 1-day average APR, weighted by the vault's split. The vault lists its pools by its own slot, so a weight goes to the branch whose stability pool the vault names, and a pool that is none of ours fails the stats read

A read returns null only when sBOLD is off (`PUBLIC_CONTRACT_SBOLD` unset); a failed read throws. K3's vault address is pinned in `src/config/sbold.ts` for chain 1: the build refuses another address there, and the app leaves sBOLD off if `_app/env.js` is edited to one. The `sbold` state object keeps the last figures it read and sets `positionError`/`statsError`, and a figure it hasn't read is null, never a stand-in such as a rate of 1.

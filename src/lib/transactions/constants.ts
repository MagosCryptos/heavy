// Shared protocol constants for transaction flows.

// ETH gas compensation required by BorrowerOperations / the zappers when
// opening a trove. Enforced exactly on-chain (Constants.sol:13 = 0.0375 ether;
// LeverageWETHZapper requires msg.value == ETH_GAS_COMPENSATION + collAmount).
// Kept here so the borrow and leverage flows can't drift to different values.
export const ETH_GAS_COMPENSATION = 37500000000000000n; // 0.0375 * 1e18

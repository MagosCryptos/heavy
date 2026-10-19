// The account the look-around tours read. A mainnet Safe (v1.5.0, threshold 2)
// that holds a loan on each of the three branches, found by asking the
// subgraph for active troves and the chain which of their owners answer
// getThreshold(). It is a real account, so a tour asserts what its page is
// made of (a loan per collateral, its tabs, its balances), never an amount.
// If its owners close a loan, the tour fails at that loan's card: find another
// Safe the same way and change the address and the collaterals the tours name.

import { getAddress } from 'viem';

export const SAFE = '0x80d9e7db72702188bf6d19d70aa25123d33fac32';

const checksummed = getAddress(SAFE);
/** How the app shortens an address: the first six characters and the last four */
export const SAFE_SHORT = `${checksummed.slice(0, 6)}…${checksummed.slice(-4)}`;

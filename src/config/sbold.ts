// K3 Capital's sBOLD vault, by chain. It is not in the protocol's deployment
// file, so the build's address check (addresses.ts) can't compare it there;
// this pins it instead. PUBLIC_CONTRACT_SBOLD is read at run time from
// _app/env.js, which sits unhashed beside the build, and a different address
// there would send BOLD approvals and deposits to another contract. On a
// chain listed here only the pinned address turns sBOLD on; a chain without
// an entry (a test deployment) takes the configured one.
//
// Mainnet's: symbol() is sBOLD and asset() is the protocol's BOLD token
// (checked against the mainnet RPC on 2026-10-18).

export const SBOLD_VAULTS: Readonly<Record<number, `0x${string}`>> = {
	1: '0x50Bd66D59911F5e086Ec87aE43C811e0D059DD11'
};

// Liquity V1 contracts still holding users' LQTY on mainnet, as upstream
// has them (submodules/bold/frontend/app/.env CONTRACT_V1_STABILITY_POOL).
// V1's LQTYStaking is the protocol's LqtyStaking (PUBLIC_CONTRACT_LQTY_STAKING).
// tests/unit/config/legacy.test.ts pins them against the submodule.

/** Liquity V1's Stability Pool, which still owes LQTY to old depositors */
export const V1_STABILITY_POOL = '0x66017D22b0f8556afDd19FC67041899Eb65a21bb' as const;

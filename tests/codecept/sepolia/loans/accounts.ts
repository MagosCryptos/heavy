// Who the Sepolia loan journeys meet besides the account they act as (a fresh
// key, holding what a scenario sets by override): the two delegates
// tests/sepolia/fixtures.ts registers as batch managers on the ETH branch,
// each under a key derived from the fixture key in .env.sepolia. Sepolia's
// list of known delegates (PUBLIC_KNOWN_DELEGATES_URL) is empty, so a person
// there names a delegate by pasting its address. A new fixture key means new
// addresses here.

import { getAddress } from 'viem';

/** The ETH branch's delegate at 6%, with a 0.5% management fee */
export const DELEGATE = getAddress('0x7ab196356A67b6DF44CB9C551bF9E8EB8B4F879D');
/** The ETH branch's delegate at 8%, with a 1% management fee */
export const OTHER_DELEGATE = getAddress('0x71d128F5DA61cbCe8e8a15Ba317eFF6295072c02');

/** How the app shortens an address: the first six characters and the last four */
export const short = (address: string) => `${address.slice(0, 6)}…${address.slice(-4)}`;

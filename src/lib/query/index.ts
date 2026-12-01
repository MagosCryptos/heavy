// The way the app reads the chain, the subgraph and the APIs, and keeps what
// it read: a Web3Value names its key and reads itself while something shows
// it (a store's value, and a component's: a balance, a fee preview, a quote),
// and a Web3Subscription is a value pushed (the chain head). A Web3Value is
// kept by key in the one cache, under its rules (cache.svelte.ts), read again
// at its period (once a block on one beat, `everyBlock`) and after a
// transaction that changes it (`invalidate`; it registers itself with
// `invalidatedBy`). Everything outside this directory imports it from here
// (CLAUDE.md); the cache is reached through a Web3Value only.

export { Web3Value, type KeyedRead, type ReaderContext } from './web3Value.svelte.js';
export { Web3Subscription } from './subscription.svelte.js';
export { everyBlock } from './blockClock.js';
export { chainMoved, sharedRequest } from './calls.js';
export { getBalance, readContract, readContracts, simulateRead } from './chain.js';
export { configure } from './config.js';
export { drop, invalidate } from './invalidation.js';
// A star, so that the app's `declare module` of this file reaches `Register`
export type * from './invalidation.js';

// The way the app reads the chain, the subgraph and the APIs, and keeps what
// it read: a Web3Value names its key and reads itself while something shows
// it (every store's value), a Web3Resource is a component's, read for its
// inputs for as long as the component lives, and a Web3Subscription is a
// value pushed (the chain head). The first two are kept by key in one cache,
// under its rules (cache.svelte.ts), read again once a block on one beat
// (`everyBlock`, `refreshEveryBlock`) and after a transaction that changes
// them (`invalidate`; each registers itself with `invalidatedBy`).
// Everything outside this directory imports it from here (CLAUDE.md); the
// cache is reached through those two only.

export { Web3Resource } from './web3Resource.svelte.js';
export { Web3Value, type KeyedRead } from './web3Value.svelte.js';
export { Web3Subscription } from './subscription.svelte.js';
export { everyBlock, refreshEveryBlock } from './blockClock.svelte.js';
export { DATA_TAGS, invalidate, type DataTag } from './invalidation.js';

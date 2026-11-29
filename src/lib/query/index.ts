// The way the app reads the chain, the subgraph and the APIs, and keeps what
// it read: each value is a Web3Query, asked for under a key (a store's) or
// read for a component's inputs (a `source`), kept by key in one cache, read
// again once a block on one beat (`everyBlock`, `refreshEveryBlock`) and
// after a transaction that changes it (`invalidate`, `onInvalidate`).
// Everything outside this directory imports it from here (CLAUDE.md); the
// cache behind it is reached through a Web3Query only.

export { Web3Query } from './web3Query.svelte.js';
export { everyBlock, refreshEveryBlock } from './blockClock.svelte.js';
export { DATA_TAGS, invalidate, onInvalidate, type DataTag } from './invalidation.js';

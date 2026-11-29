// The way the app reads the chain, the subgraph and the APIs, and keeps what
// it read: each value is a Web3Query, asked for under a key (a store's) or
// read for a component's inputs (a `source`), kept by key in one cache, read
// again once a block on one beat (`everyBlock`, `refreshEveryBlock`) and
// after a transaction that changes it (`invalidate`, `onInvalidate`). A store
// that reads by hand has the timer the queries use (`poll`) and a latest-wins
// guard for a sequence of reads (`createSequenceGuard`). Everything outside
// this directory imports it from here (CLAUDE.md).

export { Web3Query } from './web3Query.svelte.js';
export { readShared } from './cache.js';
export { everyBlock, refreshEveryBlock } from './blockClock.svelte.js';
export { DATA_TAGS, invalidate, onInvalidate, type DataTag } from './invalidation.js';
export { poll } from './poll.js';
export { createSequenceGuard } from './sequenceGuard.js';

// The way the app reads the chain, the subgraph and the APIs, and keeps what
// it read: a store's value is a Web3Query (asked for under a key), a
// component's a Web3Resource (read for its inputs), both kept by key in one
// cache under one set of rules (core.svelte.ts), read again once a block on
// one beat (`everyBlock`, `refreshEveryBlock`) and after a transaction that
// changes them (`invalidate`, `onInvalidate`). Everything outside this
// directory imports it from here (CLAUDE.md); the cache and the rules behind
// it are reached through those two only.

export { Web3Query } from './web3Query.svelte.js';
export { Web3Resource } from './web3Resource.svelte.js';
export { everyBlock, refreshEveryBlock } from './blockClock.svelte.js';
export { DATA_TAGS, invalidate, onInvalidate, type DataTag } from './invalidation.js';

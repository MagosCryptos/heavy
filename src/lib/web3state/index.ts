// The way the app reads the chain, the subgraph and the APIs, and keeps what
// it read. A reader is an async function that asks through the reads of the
// chain below (or `sharedRequest`), each answered by the call for a block, so
// whoever calls it within the block holds one answer. A Web3Value is made
// from a reader and what it is called with, names no key, and reads itself
// while something shows it (a state object's value, and a component's: a balance, a
// fee preview, a quote): once a block on one beat (`everyBlock`) and after
// any transaction (`invalidate`), unless it says otherwise. A
// Web3Subscription is a value pushed (the chain head), and a Web3Transaction
// is a transaction sent and seen through, which has the reads follow it.
// Everything outside this directory imports it from here (CLAUDE.md); the
// cache is reached through a Web3Value only.

export { Web3Value, type ReaderContext } from './web3Value.svelte.js';
export { Web3Derived } from './web3Derived.svelte.js';
export { Web3Subscription } from './web3Subscription.svelte.js';
export { Web3Transaction } from './web3Transaction.svelte.js';
export type { Deferral, SentTransaction } from './mining.js';
export { Web3Flow, type Web3FlowSettings } from './web3Flow.svelte.js';
export { Web3FlowStep, type Web3FlowStepOptions } from './web3FlowStep.svelte.js';
export { Web3TermsMovedError } from './web3TermsMovedError.js';
export { Web3ReadError } from './web3ReadError.js';
export { Web3TransactionError } from './web3TransactionError.js';
export { Web3FlowSubmit } from './web3FlowSubmit.svelte.js';
export { chainHeadSeen, everyBlock } from './blockClock.js';
export { chainMoved, sharedRequest } from './calls.js';
export { getBalance, getBytecode, readContract, readContracts, simulateRead } from './chain.js';
export type { WalletAnswer, WriteContract } from './write.js';
export { revertOf } from './revert.js';
export { isPlainAccount } from './plainAccount.js';
export { waitingTransactions } from './waitingTransactions.js';
export { configure, type Web3SignerSettings } from './config.js';
export type { Web3ChainSettings } from './position.js';
export { drop, invalidate } from './invalidation.js';
// A star, so that the app's `declare module` of this file reaches `Register`
export type * from './invalidation.js';

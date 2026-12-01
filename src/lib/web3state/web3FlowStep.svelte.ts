// One step of a flow: a transaction with a label, and its failure as the user
// is told it. What a Web3Transaction holds of where it stands (`status`,
// `hash`, `unmined`) the step hands on; the flow it belongs to runs it.

import type { Hash } from 'viem';
import type { Tag } from './invalidation.js';
import type { Web3Transaction } from './web3Transaction.svelte.js';

/** What a step is made from */
export interface Web3FlowStepOptions {
	id: string;
	label: string;
	/** Asks the wallet and returns what it hands back; it sends and does not wait */
	send: () => Promise<Hash>;
	/** The kinds of data this step changes, where that is not what its flow names */
	invalidates?: readonly Tag[];
	/**
	 * The step sends terms fixed when the flow was built (a minimum out, a
	 * flash-loan size), held by the values that name these tags as
	 * `droppedBy`. Once its simulation reverts, sending the same terms again
	 * can't succeed: the tags are dropped, and the flow is spent
	 */
	drops?: readonly Tag[];
}

/**
 * What a step throws, before it asks the wallet, when the terms it was built
 * from no longer hold. Sending them again would fail the same way, so its
 * flow is spent, and has to be started again.
 */
export class TermsMovedError extends Error {
	constructor(message: string) {
		super(message);
		this.name = 'TermsMovedError';
	}
}

export class Web3FlowStep {
	readonly id: string;
	readonly label: string;
	readonly drops: readonly Tag[];
	/** The transaction this step is */
	readonly transaction: Web3Transaction;
	/** Why it failed, as the user is told it */
	error = $state<{ name: string; message: string }>();

	constructor(options: Web3FlowStepOptions, transaction: Web3Transaction) {
		this.id = options.id;
		this.label = options.label;
		this.drops = options.drops ?? [];
		this.transaction = transaction;
	}

	/** 'pending' while the wallet is asked, 'confirming' until the transaction is mined */
	get status() {
		return this.transaction.status;
	}

	/** The transaction, once there is one */
	get hash() {
		return this.transaction.hash ?? undefined;
	}

	/** The request the wallet handed back in place of a hash, until it is carried out */
	get requestId() {
		return this.transaction.id ?? undefined;
	}

	/** It failed or was stopped with a transaction sent that may still be mined */
	get unmined() {
		return this.transaction.unmined;
	}
}

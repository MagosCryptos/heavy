/**
 * A transaction that did not do its work for a reason the layer finds, not
 * one the wallet or the chain said. The layer holds no sentence for a user:
 * `reason` is what the app words
 *
 * - `reverted`: mined, and reverted
 * - `cancelled`: cancelled in the wallet
 * - `replaced`: another transaction took its nonce
 * - `unanswered`: the wallet handed back no transaction
 * - `readsBehind`: not sent: the node read from doesn't hold the block the
 *   last transaction was mined in yet
 */
export class Web3TransactionError extends Error {
	readonly reason: 'reverted' | 'cancelled' | 'replaced' | 'unanswered' | 'readsBehind';

	constructor(reason: Web3TransactionError['reason']) {
		super(`Transaction: ${reason}`);
		this.name = 'Web3TransactionError';
		this.reason = reason;
	}
}

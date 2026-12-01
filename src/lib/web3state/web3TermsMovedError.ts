// What a step of a flow throws, before it asks the wallet, when the terms it
// was built from no longer hold (a minimum out, a share price). Sending them
// again would fail the same way, so its flow is spent, and has to be started
// again.

export class Web3TermsMovedError extends Error {
	constructor(message: string) {
		super(message);
		this.name = 'Web3TermsMovedError';
	}
}

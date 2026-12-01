// A form's submit: the code that builds a request and starts its flow, with
// the two things every form shows around it.
//
// A flow's steps are built before anything is on screen (allowance reads,
// quotes), so a failure there rejects with no transaction UI to show it. This
// holds the `isSubmitting` flag and the error text a page shows for it, so no
// page writes that try/catch itself.

import { config } from './config.js';

export class Web3FlowAction {
	/** A start is running, wallet prompts included: disable the submit button */
	isSubmitting = $state(false);
	/** Why the last start failed, for the page's alert; null when it worked or hasn't run */
	error = $state<string | null>(null);
	#runs = 0;
	readonly #describe: (error: unknown) => string;

	/** `describe` says a failed start as the user is told it */
	constructor(describe: (error: unknown) => string) {
		this.#describe = describe;
	}

	/**
	 * Run `start`, which builds the request and awaits the flow. Never
	 * rejects: a failure becomes `error`, and is reported ("Failed to start
	 * <label> flow:"). Only the newest run sets the state, so an older one
	 * finishing late can't clear a newer one's pending flag or error.
	 */
	async run(label: string, start: () => Promise<unknown>): Promise<void> {
		const run = ++this.#runs;
		this.isSubmitting = true;
		this.error = null;
		try {
			await start();
		} catch (error) {
			config.onError(`Failed to start ${label} flow:`, error);
			if (run === this.#runs) this.error = this.#describe(error);
		} finally {
			if (run === this.#runs) this.isSubmitting = false;
		}
	}

	/** Dismiss the error, as when the user edits the form */
	clear(): void {
		this.error = null;
	}
}

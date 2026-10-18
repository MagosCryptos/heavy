// A form's submit: the code that builds a request and calls
// txContext.startFlow, with the two things every form shows around it.
//
// startFlow builds the steps before the modal opens (allowance reads, quotes,
// a proxy probe), so a failure there rejects with no transaction UI on
// screen. Each page used to hold an `isSubmitting` flag and a `startError`
// string, set them around a try/catch, log, and describe the failure with
// describeFlowStartError; this is that, written once.

import { describeFlowStartError } from './startError.js';

export class FlowAction {
	/** A start is running, wallet prompts included: disable the submit button */
	isSubmitting = $state(false);
	/** Why the last start failed, for the page's alert; null when it worked or hasn't run */
	error = $state<string | null>(null);
	#runs = 0;

	/**
	 * Run `start`, which builds the request and awaits `txContext.startFlow`.
	 * Never rejects: a failure becomes `error`. `label` names the flow in the
	 * console ("Failed to start <label> flow:"). Only the newest run sets the
	 * state, so an older one finishing late can't clear a newer one's pending
	 * flag or error.
	 */
	async run(label: string, start: () => Promise<unknown>): Promise<void> {
		const run = ++this.#runs;
		this.isSubmitting = true;
		this.error = null;
		try {
			await start();
		} catch (error) {
			console.error(`Failed to start ${label} flow:`, error);
			if (run === this.#runs) this.error = describeFlowStartError(error);
		} finally {
			if (run === this.#runs) this.isSubmitting = false;
		}
	}

	/** Dismiss the error, as when the user edits the form */
	clear(): void {
		this.error = null;
	}
}

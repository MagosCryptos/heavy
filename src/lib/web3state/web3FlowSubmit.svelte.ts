// A form's start of a flow, with the two things every form shows around it.
//
// A flow's steps are built before anything of it is on screen (allowance
// reads, quotes), so a failure there has no transaction UI to show it. This
// holds the `isSubmitting` flag and the error text a page shows for it, so no
// page writes that try/catch itself.

import { config } from './config.js';
import { report, worded } from './contain.js';

export class Web3FlowSubmit {
	/** A start is running, wallet prompts included: disable the submit button */
	isSubmitting = $state(false);
	/** Why the last start failed, for the page's alert; null when it worked or hasn't run */
	error = $state<string | null>(null);
	#runs = 0;

	/**
	 * Run `start`, which builds the request and awaits its flow. Never
	 * rejects: a failure becomes `error`, said as the layer was told
	 * (`describeStart`), and is reported ("Failed to start <label> flow:").
	 * Only the newest run sets the state, so an older one finishing late can't
	 * clear a newer one's pending flag or error.
	 */
	async run(label: string, start: () => Promise<unknown>): Promise<void> {
		const run = ++this.#runs;
		this.isSubmitting = true;
		this.error = null;
		try {
			await start();
		} catch (error) {
			report(`Failed to start ${label} flow:`, error);
			if (run === this.#runs) this.error = describeStart(error);
		} finally {
			if (run === this.#runs) this.isSubmitting = false;
		}
	}

	/** Dismiss the error, as when the user edits the form */
	clear(): void {
		this.error = null;
	}
}

function describeStart(error: unknown): string {
	// Told nothing, the layer has no words of its own: the error as it is
	const say = config.flows?.describeStart ?? config.flows?.describe ?? String;
	return worded(say, error);
}

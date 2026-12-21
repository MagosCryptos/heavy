// What the app hands the layer runs in the middle of the layer's own work: a
// tick on the beat, with others to call after it; a reporter, with a read
// still to settle; the close of a subscription, with another to open; the
// words for a failure, with a flow to end. One that throws has failed itself,
// and ends none of that.

import { config } from './config.js';

/**
 * Tells the app of a failure nobody is handed (`onError`). Never throws: when
 * the reporter does, the failure goes to the console, and the reporter's own
 * with it
 */
export function report(message: string, error: unknown): void {
	try {
		config.onError(message, error);
	} catch (thrown) {
		console.error(message, error);
		console.error('Failed to report a failure:', thrown);
	}
}

/** Runs `what`: a throw, or a rejection, is reported as `message`, and is nobody else's */
export function contain(message: string, what: () => unknown): void {
	try {
		const ran = what();
		if (ran instanceof Promise) ran.catch((thrown) => report(message, thrown));
	} catch (thrown) {
		report(message, thrown);
	}
}

/** `failure` as the app words it (`say`), or as it is where that throws: the layer has no words of its own */
export function worded<T>(say: (failure: T) => string, failure: T): string {
	try {
		return say(failure);
	} catch (thrown) {
		report('Failed to word a failure:', thrown);
		return String(failure);
	}
}

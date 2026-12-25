// A $derived no effect owns can't show a value: Svelte doesn't say whether an
// effect reads it or an event handler does, so a value read in one is read
// for nobody, and would hold what it last held through every block and
// transaction after. A Web3Value therefore refuses to be read in one, with
// two exceptions, both the layer's own, where whatever reads the $derived
// shows the values itself: the $derived a value works its key out in (`of`,
// which the effect that shows the value calls again), and a Web3Derived's
// (whose `current` reads the values it was made from first).
//
// Svelte names the reaction that is running by its abort signal, one for
// each run, so a stranger's $derived that runs inside one of the layer's is
// told from it: its signal is another.

import { getAbortSignal } from './sharedPackages.js';

// The layer's own $derived that is running, and the values it may read
// (null: any)
let running: { signal: AbortSignal; shows: ReadonlySet<unknown> | null } | null = null;

/** Runs `work`, the body of one of the layer's own $deriveds, which may read `shows` (null: any value) */
export function asOwnDerived<T>(shows: ReadonlySet<unknown> | null, work: () => T): T {
	const outer = running;
	running = { signal: getAbortSignal(), shows };
	try {
		return work();
	} finally {
		running = outer;
	}
}

/** Whether `value`, read now in a $derived no effect owns, is read by one of the layer's own that may read it */
export function readByOwnDerived(value: unknown): boolean {
	return (
		running !== null &&
		getAbortSignal() === running.signal &&
		(running.shows === null || running.shows.has(value))
	);
}

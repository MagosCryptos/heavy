// A store's command (`refresh`, `ensureLoaded`, `keepFresh`'s first read)
// returns nothing, as it does for the page that calls it: a test waits for the
// reads it started to land, whose mocked answers come within one turn of the
// event loop, under fake timers or real ones.

import { vi } from 'vitest';

/** Lets the reads already started land */
export async function settled(): Promise<void> {
	if (vi.isFakeTimers()) await vi.advanceTimersByTimeAsync(0);
	else await new Promise((resolve) => setTimeout(resolve, 0));
}

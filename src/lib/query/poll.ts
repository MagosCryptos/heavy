// Polling that stops while the tab is hidden: an open tab nobody is looking
// at sends no request, where each one polled the chain in the background, a
// few dozen requests a minute.

/**
 * Call `tick` every `intervalMs` while the page is visible. Ticks that fall
 * while the tab is hidden are skipped, and if one was, `tick` runs as soon
 * as the tab is visible again, so the data isn't an interval old on return.
 * Returns a cleanup.
 */
export function poll(tick: () => void, intervalMs: number): () => void {
	let missed = false;
	const interval = setInterval(() => {
		if (document.hidden) {
			missed = true;
			return;
		}
		tick();
	}, intervalMs);

	const onVisibilityChange = () => {
		if (document.hidden || !missed) return;
		missed = false;
		tick();
	};
	document.addEventListener('visibilitychange', onVisibilityChange);

	return () => {
		clearInterval(interval);
		document.removeEventListener('visibilitychange', onVisibilityChange);
	};
}

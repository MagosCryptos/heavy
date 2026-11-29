// Polling that stops while the tab is hidden. Each open tab polled prices,
// pools, shutdown, safety mode and RPC health in the background, about 20
// requests a minute even with Multicall3, for pages nobody was looking at
// (about 30 now that they are read once a block: `utils/timing.ts`).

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

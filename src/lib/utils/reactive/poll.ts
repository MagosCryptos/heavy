// Polling that stops while the tab is hidden. Each open tab polled prices,
// pools, shutdown, safety mode and RPC health in the background, about 20
// requests a minute even with Multicall3, for pages nobody was looking at.

/**
 * How often to read again what follows the chain block by block: Ethereum's
 * slot time. Since the Merge a block lands only on a 12 s slot (a missed slot
 * leaves a longer gap, never a shorter one), so a faster re-read spends
 * requests on answers that can't have changed. Mainnet and Sepolia both.
 */
export const BLOCK_TIME_MS = 12_000;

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

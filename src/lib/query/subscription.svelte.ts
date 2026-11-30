// A value its source pushes rather than the app reads: the chain head, over
// the RPC's WebSocket. What a Web3Value does for a read this does for a
// subscription: a failure hides the value, is logged once a run, and is tried
// again at `retryDelay` while the tab is visible; and since a socket can stay
// open and push nothing (a browser's WebSocket can't tell a dead connection
// from a quiet one), one that is silent too long has failed as well.

import { everyBlock } from './blockClock.svelte.js';
import { poll } from './poll.js';
import { retryDelay } from '#lib/utils/timing.js';

interface Web3SubscriptionOptions<T> {
	/** What a failure is logged as: `Failed to <label>:` */
	label: string;
	/**
	 * Opens the subscription, which calls `push` with each value and `fail`
	 * once it has failed (closed, refused), and returns its close. What one
	 * given up on still calls is dropped.
	 */
	open: (push: (value: T) => void, fail: (error: Error) => void) => () => void;
	/** One that pushes nothing for this long has failed: checked on the block clock's beat */
	silenceMs: number;
}

/**
 * Make one as a store's field, and `start()` it where it is shown (the root
 * layout); the stop it returns closes it.
 *
 *     #heads = new Web3Subscription<bigint>({
 *       label: 'follow the chain head',
 *       silenceMs: 3 * BLOCK_TIME_MS,
 *       open: (push, fail) => watchHeads(url, push, fail)
 *     });
 */
export class Web3Subscription<T> {
	/** The latest value pushed; null before the first, and while the subscription is down */
	current = $state.raw<T | null>(null);

	readonly #options: Web3SubscriptionOptions<T>;
	// Which opening is the current one: a value or a failure from another is dropped
	#opened = 0;
	#close: (() => void) | undefined;
	#stopRetry: (() => void) | undefined;
	// When the latest value came, or the subscription was opened
	#heardAt = 0;
	// Failures in a row: the first is logged, and each waits longer
	#failures = 0;

	constructor(options: Web3SubscriptionOptions<T>) {
		this.#options = options;
	}

	/**
	 * Subscribe until the returned stop. A failure, or `silenceMs` with
	 * nothing pushed, hides the value and subscribes again at `retryDelay`
	 * (5, 15, 45 s, then every minute) while the tab is visible.
	 */
	start(): () => void {
		this.#open();
		const { silenceMs } = this.#options;
		const stopWatch = everyBlock(() => {
			if (this.#close && Date.now() - this.#heardAt >= silenceMs) {
				this.#fail(new Error(`nothing pushed in ${silenceMs / 1000} s`));
			}
		});
		return () => {
			stopWatch();
			this.#shut();
			this.#stopRetry?.();
			this.#stopRetry = undefined;
			this.#failures = 0;
			this.current = null;
		};
	}

	#open() {
		const opened = ++this.#opened;
		this.#heardAt = Date.now();
		const close = this.#options.open(
			(value) => {
				if (opened !== this.#opened) return;
				this.#heardAt = Date.now();
				this.#failures = 0;
				this.current = value;
			},
			(error) => {
				if (opened === this.#opened) this.#fail(error);
			}
		);
		// It failed as it opened, and has been given up on already
		if (opened !== this.#opened) close();
		else this.#close = close;
	}

	#shut() {
		this.#opened++;
		const close = this.#close;
		this.#close = undefined;
		close?.();
	}

	#fail(error: Error) {
		this.#shut();
		this.current = null;
		if (this.#failures === 0) console.error(`Failed to ${this.#options.label}:`, error);
		this.#failures++;
		// poll waits for a hidden tab to show; its first tick is the retry
		this.#stopRetry = poll(() => {
			this.#stopRetry?.();
			this.#stopRetry = undefined;
			this.#open();
		}, retryDelay(this.#failures));
	}
}

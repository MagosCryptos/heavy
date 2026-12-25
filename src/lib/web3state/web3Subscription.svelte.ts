// A value its source pushes rather than the app reads: the chain head, over
// the RPC's WebSocket. What a Web3Value does for a read this does for a
// subscription: a failure hides the value, is logged once a run, and is tried
// again at `retryDelay` while the tab is visible; and since a socket can stay
// open and push nothing (a browser's WebSocket can't tell a dead connection
// from a quiet one), one that is silent too long has failed as well.

import { everyBlock } from './blockClock.js';
import { poll } from './poll.js';
import { config } from './config.js';
import { contain, report } from './contain.js';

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
 * Make one as a state object's field, and `start()` it where it is shown (the root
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
	// How many starts have not been stopped, and the end of the silence watch
	#starts = 0;
	#stopWatch: (() => void) | undefined;

	constructor(options: Web3SubscriptionOptions<T>) {
		this.#options = options;
	}

	/**
	 * Subscribe until the returned stop. A failure, or `silenceMs` with
	 * nothing pushed, hides the value and subscribes again at `retryDelay`
	 * (5, 15, 45 s, then every minute) while the tab is visible. Started again
	 * while it is up, it is one subscription until the last stop.
	 */
	start(): () => void {
		if (this.#starts++ === 0) {
			this.#open();
			const { silenceMs } = this.#options;
			this.#stopWatch = everyBlock(() => {
				if (this.#close && Date.now() - this.#heardAt >= silenceMs) {
					this.#fail(new Error(`nothing pushed in ${silenceMs / 1000} s`));
				}
			});
		}
		let stopped = false;
		return () => {
			// Each stop ends its own start, once
			if (stopped) return;
			stopped = true;
			if (--this.#starts > 0) return;
			this.#stopWatch?.();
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
		const fail = (error: Error) => {
			if (opened === this.#opened) this.#fail(error);
		};
		let close: () => void;
		try {
			close = this.#options.open((value) => {
				if (opened !== this.#opened) return;
				this.#heardAt = Date.now();
				this.#failures = 0;
				this.current = value;
			}, fail);
		} catch (thrown) {
			// One that throws as it opens has failed like any other
			fail(
				thrown instanceof Error
					? thrown
					: new Error(`Failed to ${this.#options.label}`, { cause: thrown })
			);
			return;
		}
		this.#close = close;
		// It failed as it opened, and has been given up on already
		if (opened !== this.#opened) this.#shut();
	}

	#shut() {
		this.#opened++;
		const close = this.#close;
		this.#close = undefined;
		if (close) contain(`Failed to ${this.#options.label}, as it was closed:`, close);
	}

	#fail(error: Error) {
		this.#shut();
		this.current = null;
		if (this.#failures === 0) report(`Failed to ${this.#options.label}:`, error);
		this.#failures++;
		// poll waits for a hidden tab to show; its first tick is the retry
		this.#stopRetry = poll(() => {
			this.#stopRetry?.();
			this.#stopRetry = undefined;
			this.#open();
		}, config.retryDelay(this.#failures));
	}
}

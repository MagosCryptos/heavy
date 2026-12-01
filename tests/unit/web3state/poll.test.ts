import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { poll } from '#lib/web3state/poll.js';

let hidden = false;

function setHidden(value: boolean) {
	hidden = value;
	document.dispatchEvent(new Event('visibilitychange'));
}

describe('poll', () => {
	beforeEach(() => {
		vi.useFakeTimers();
		hidden = false;
		Object.defineProperty(document, 'hidden', { configurable: true, get: () => hidden });
	});

	afterEach(() => {
		vi.useRealTimers();
		Reflect.deleteProperty(document, 'hidden');
	});

	it('ticks every interval while the tab is visible', () => {
		const tick = vi.fn();
		const stop = poll(tick, 1000);

		vi.advanceTimersByTime(3000);

		expect(tick).toHaveBeenCalledTimes(3);
		stop();
	});

	it('skips ticks while the tab is hidden, and catches up once on return', () => {
		const tick = vi.fn();
		const stop = poll(tick, 1000);

		setHidden(true);
		vi.advanceTimersByTime(5000);
		expect(tick).not.toHaveBeenCalled();

		setHidden(false);
		expect(tick).toHaveBeenCalledTimes(1);
		stop();
	});

	it('doesn’t tick on return when no tick was skipped', () => {
		const tick = vi.fn();
		const stop = poll(tick, 1000);

		setHidden(true);
		vi.advanceTimersByTime(500);
		setHidden(false);

		expect(tick).not.toHaveBeenCalled();
		stop();
	});

	it('catches up once: a later return with no tick skipped ticks no more', () => {
		const tick = vi.fn();
		const stop = poll(tick, 1000);
		setHidden(true);
		vi.advanceTimersByTime(1000);
		setHidden(false);
		expect(tick).toHaveBeenCalledTimes(1);

		setHidden(true);
		vi.advanceTimersByTime(500);
		setHidden(false);

		expect(tick).toHaveBeenCalledTimes(1);
		stop();
	});

	it('stops ticking and listening once cleaned up', () => {
		const tick = vi.fn();
		const stop = poll(tick, 1000);

		setHidden(true);
		vi.advanceTimersByTime(1000);
		stop();
		setHidden(false);
		vi.advanceTimersByTime(3000);

		expect(tick).not.toHaveBeenCalled();
	});
});

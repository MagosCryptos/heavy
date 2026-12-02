// Fake timers and a fake Date, installed before anything else is imported.
// Promises and Vue's scheduler (microtasks) are left real.
import FakeTimers from '@sinonjs/fake-timers';

export const T0 = 1_700_000_000_000;
// a real watchdog: a probe that awaits something that never settles ends itself
const realSetTimeout = globalThis.setTimeout;
realSetTimeout(() => {
	console.log('PROBE TIMED OUT after 10 s of real time');
	process.exit(1);
}, 10_000).unref?.();
export const clock = FakeTimers.install({
	now: T0,
	toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date']
});
/** ms since the probe began, on the fake clock */
export const t = () => Date.now() - T0;

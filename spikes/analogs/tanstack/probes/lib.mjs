// Shared by every probe: fake timers (installed before query-core is used), a fake queryFn whose
// calls are settled by hand, and a one-line print of an observer result.
import FakeTimers from '@sinonjs/fake-timers';

export const clock = FakeTimers.install({
	now: 1_000_000,
	toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date']
});

const core = await import('@tanstack/query-core');
export const {
	QueryClient,
	QueryObserver,
	focusManager,
	onlineManager,
	keepPreviousData,
	skipToken,
	replaceEqualDeep,
	hashKey
} = core;
export { core };

// Under bun/node query-core takes the process for a server (`typeof window === 'undefined'`): no
// refetch interval, no stale timer, 0 retries, gcTime Infinity. The probes are about the browser.
core.environmentManager.setIsServer(() => false);

// query-core logs with console.error outside production; keep the probe output to its own lines
export const silenced = [];
console.error = (...args) => {
	silenced.push(args.map(String).join(' '));
};

export const t = () => `t=${((Date.now() - 1_000_000) / 1000).toFixed(1)}s`;
export const say = (...args) => console.log(...args);
export const head = (name) => console.log(`\nPROBE ${name}`);
export const section = (title) => console.log(`\n-- ${title}`);

// Let promise chains and 0 ms notifications run without moving the clock on
export const settle = async () => {
	for (let i = 0; i < 5; i++) await clock.tickAsync(0);
};
export const advance = async (ms) => {
	await clock.tickAsync(ms);
	await settle();
};

/**
 * A queryFn whose every call is held until the probe settles it.
 * `readsSignal`: whether the function touches `context.signal` (query-core treats a fetch whose
 * signal was read as cancellable, one whose signal was not as "let it finish").
 */
export function fakeFetcher({ readsSignal = false } = {}) {
	const calls = [];
	const fn = (context) => {
		let resolve, reject;
		const promise = new Promise((res, rej) => {
			resolve = res;
			reject = rej;
		});
		const call = {
			n: calls.length + 1,
			startedAt: Date.now(),
			aborted: false,
			settled: false,
			resolve: (v) => {
				call.settled = true;
				resolve(v);
			},
			reject: (e) => {
				call.settled = true;
				reject(e);
			}
		};
		if (readsSignal) {
			context.signal.addEventListener('abort', () => {
				call.aborted = true;
			});
		}
		calls.push(call);
		return promise;
	};
	fn.calls = calls;
	fn.last = () => calls.at(-1);
	return fn;
}

const show = (v) => {
	if (v === undefined) return 'undefined';
	if (v === null) return 'null';
	if (v instanceof Error) return `Error(${v.message})`;
	if (typeof v === 'bigint') return `${v}n`;
	if (typeof v === 'object')
		return JSON.stringify(v, (_, x) => (typeof x === 'bigint' ? `${x}n` : x));
	return String(v);
};

export const brief = (r) =>
	`status=${r.status} fetchStatus=${r.fetchStatus} data=${show(r.data)} error=${show(r.error)} isStale=${r.isStale} isPlaceholderData=${r.isPlaceholderData} failureCount=${r.failureCount}`;

export const full = (r) =>
	[
		`status=${r.status} fetchStatus=${r.fetchStatus} data=${show(r.data)} error=${show(r.error)}`,
		`isPlaceholderData=${r.isPlaceholderData} isStale=${r.isStale} isFetching=${r.isFetching} isLoading=${r.isLoading} isRefetching=${r.isRefetching}`,
		`isLoadingError=${r.isLoadingError} isRefetchError=${r.isRefetchError} isPaused=${r.isPaused} isEnabled=${r.isEnabled}`,
		`dataUpdatedAt=${r.dataUpdatedAt ? 'set' : 0} errorUpdatedAt=${r.errorUpdatedAt ? 'set' : 0} failureCount=${r.failureCount} failureReason=${show(r.failureReason)}`
	]
		.map((line) => `     ${line}`)
		.join('\n');

export const queryOf = (client, key) => client.getQueryCache().find({ queryKey: key, exact: true });

// Ends the probe. Exits by hand: a query left in a cache holds a gcTime timer (5 min by default),
// and one scheduled after the fake clock is gone would keep the process alive.
export async function done() {
	await settle();
	clock.uninstall();
	process.exit(0);
}

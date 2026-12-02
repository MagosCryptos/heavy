// Q2 (R2, R3): what starts and stops fetching, unobserved queries, gcTime, refetchInterval in a
// hidden tab, the paused fetch status, and whether queries share a clock.
import {
	QueryClient,
	QueryObserver,
	focusManager,
	onlineManager,
	fakeFetcher,
	head,
	section,
	say,
	settle,
	advance,
	queryOf,
	clock,
	t,
	done
} from './lib.mjs';

head('p02-observers-timers');

/** A queryFn that answers by itself after `latency` ms and logs when each call began. */
function timedFetcher(latency, log, name) {
	let n = 0;
	return () => {
		const call = ++n;
		log.push(`${name}#${call}@${((Date.now() - start) / 1000).toFixed(0)}s`);
		return new Promise((resolve) => setTimeout(() => resolve(`${name}-${call}`), latency));
	};
}
let start = Date.now();

section('A. what starts and stops fetching');
{
	const client = new QueryClient();
	client.mount();
	const fn = fakeFetcher({ readsSignal: true });
	const observer = new QueryObserver(client, {
		queryKey: ['a'],
		queryFn: fn,
		refetchInterval: 10_000
	});
	await advance(30_000);
	say(
		`observer constructed, nobody subscribed, 30 s: calls=${fn.calls.length}; query in cache=${!!queryOf(client, ['a'])}`
	);
	const unsubscribe = observer.subscribe(() => {});
	await settle();
	say(`first subscribe: calls=${fn.calls.length}`);
	fn.calls[0].resolve('v1');
	await settle();
	await advance(10_000);
	say(`interval tick after 10 s: calls=${fn.calls.length}`);
	fn.calls[1].resolve('v2');
	await settle();
	unsubscribe();
	await advance(60_000);
	say(`unsubscribed, 60 s later: calls=${fn.calls.length} (the interval left with the observer)`);
}

section('B. an unobserved query on invalidation, and on the next mount');
{
	const client = new QueryClient();
	client.mount();
	const fn = fakeFetcher();
	const observer = new QueryObserver(client, { queryKey: ['b'], queryFn: fn, staleTime: 60_000 });
	let unsubscribe = observer.subscribe(() => {});
	fn.calls[0].resolve('v1');
	await settle();
	unsubscribe();
	client.invalidateQueries({ queryKey: ['b'] });
	await advance(5_000);
	say(
		`invalidated while unobserved: calls=${fn.calls.length} isInvalidated=${queryOf(client, ['b']).state.isInvalidated}`
	);
	const second = new QueryObserver(client, { queryKey: ['b'], queryFn: fn, staleTime: 60_000 });
	unsubscribe = second.subscribe(() => {});
	await settle();
	const r = second.getCurrentResult();
	say(
		`an observer mounts 5 s later (staleTime 60 s): calls=${fn.calls.length} data=${r.data} isStale=${r.isStale} isFetching=${r.isFetching}`
	);
	unsubscribe();
}

section('C. gcTime');
{
	const client = new QueryClient();
	client.mount();
	const fn = fakeFetcher();
	const observer = new QueryObserver(client, { queryKey: ['c'], queryFn: fn });
	const unsubscribe = observer.subscribe(() => {});
	fn.calls[0].resolve('v1');
	await settle();
	await advance(10 * 60_000);
	say(`observed for 10 min: in cache=${!!queryOf(client, ['c'])}`);
	unsubscribe();
	await advance(5 * 60_000 - 1);
	say(`unobserved for 5 min less 1 ms: in cache=${!!queryOf(client, ['c'])}`);
	await advance(1);
	say(`unobserved for 5 min (default gcTime): in cache=${!!queryOf(client, ['c'])}`);

	const fn0 = fakeFetcher();
	const o0 = new QueryObserver(client, { queryKey: ['c0'], queryFn: fn0, gcTime: 0 });
	const un0 = o0.subscribe(() => {});
	fn0.calls[0].resolve('v1');
	await settle();
	un0();
	await settle();
	say(`gcTime 0, observer left: in cache=${!!queryOf(client, ['c0'])}`);
}

section(
	'D. refetchInterval and a hidden tab (focusManager.setFocused(false) stands for visibilityState hidden)'
);
for (const inBackground of [false, true]) {
	const client = new QueryClient();
	client.mount();
	const log = [];
	start = Date.now();
	const observer = new QueryObserver(client, {
		queryKey: ['d'],
		queryFn: timedFetcher(0, log, 'd'),
		refetchInterval: 10_000,
		refetchIntervalInBackground: inBackground,
		staleTime: 0
	});
	const unsubscribe = observer.subscribe(() => {});
	await advance(10_000);
	focusManager.setFocused(false);
	const timersHidden = clock.countTimers();
	await advance(35_000);
	const whileHidden = log.length;
	focusManager.setFocused(true);
	await settle();
	say(
		`refetchIntervalInBackground=${inBackground}: fetches ${log.join(' ')} | of them while hidden (10-45 s): ${whileHidden - 2} | timers still scheduled while hidden: ${timersHidden}`
	);
	unsubscribe();
	focusManager.setFocused(undefined);
}

section(
	'E. is there one clock? two observed queries, 12 s interval each, the second mounted 5 s after the first'
);
{
	const client = new QueryClient();
	client.mount();
	const log = [];
	start = Date.now();
	const a = new QueryObserver(client, {
		queryKey: ['e1'],
		queryFn: timedFetcher(0, log, 'A'),
		refetchInterval: 12_000
	});
	const ua = a.subscribe(() => {});
	await advance(5_000);
	const b = new QueryObserver(client, {
		queryKey: ['e2'],
		queryFn: timedFetcher(0, log, 'B'),
		refetchInterval: 12_000
	});
	const ub = b.subscribe(() => {});
	await advance(40_000);
	say(`fetch starts: ${log.join(' ')}`);
	ua();
	ub();
}
{
	const client = new QueryClient();
	client.mount();
	const log = [];
	start = Date.now();
	const a = new QueryObserver(client, {
		queryKey: ['e3'],
		queryFn: timedFetcher(3_000, log, 'slow'),
		refetchInterval: 10_000
	});
	const ua = a.subscribe(() => {});
	await advance(60_000);
	say(
		`interval 10 s, each fetch takes 3 s: ${log.join(' ')} (the interval restarts on every state change of the query)`
	);
	ua();
}
{
	const client = new QueryClient();
	client.mount();
	const log = [];
	start = Date.now();
	const fn = timedFetcher(0, log, 'shared');
	const a = new QueryObserver(client, { queryKey: ['e4'], queryFn: fn, refetchInterval: 10_000 });
	const b = new QueryObserver(client, { queryKey: ['e4'], queryFn: fn, refetchInterval: 4_000 });
	const ua = a.subscribe(() => {});
	const ub = b.subscribe(() => {});
	await advance(21_000);
	say(`two observers of one query, intervals 10 s and 4 s: ${log.join(' ')}`);
	ua();
	ub();
}

section('F. the paused fetch status (onlineManager)');
{
	const client = new QueryClient();
	client.mount();
	onlineManager.setOnline(false);
	const fn = fakeFetcher();
	const observer = new QueryObserver(client, { queryKey: ['f'], queryFn: fn });
	const unsubscribe = observer.subscribe(() => {});
	await settle();
	let r = observer.getCurrentResult();
	say(
		`mounted offline: calls=${fn.calls.length} status=${r.status} fetchStatus=${r.fetchStatus} isPaused=${r.isPaused} isLoading=${r.isLoading}`
	);
	onlineManager.setOnline(true);
	await settle();
	r = observer.getCurrentResult();
	say(`online: calls=${fn.calls.length} status=${r.status} fetchStatus=${r.fetchStatus}`);
	unsubscribe();

	const always = fakeFetcher();
	onlineManager.setOnline(false);
	const o2 = new QueryObserver(client, {
		queryKey: ['f2'],
		queryFn: always,
		networkMode: 'always'
	});
	const u2 = o2.subscribe(() => {});
	await settle();
	say(
		`networkMode 'always', offline: calls=${always.calls.length} fetchStatus=${o2.getCurrentResult().fetchStatus}`
	);
	u2();
	onlineManager.setOnline(true);
}

section('G. a retry in a hidden tab');
{
	const client = new QueryClient();
	client.mount();
	const fn = fakeFetcher();
	const observer = new QueryObserver(client, { queryKey: ['g'], queryFn: fn });
	const unsubscribe = observer.subscribe(() => {});
	focusManager.setFocused(false);
	fn.calls[0].reject(new Error('boom'));
	await advance(60_000);
	let r = observer.getCurrentResult();
	say(
		`first attempt failed while hidden, 60 s: calls=${fn.calls.length} status=${r.status} fetchStatus=${r.fetchStatus} failureCount=${r.failureCount}`
	);
	focusManager.setFocused(true);
	await settle();
	r = observer.getCurrentResult();
	say(`visible again: calls=${fn.calls.length} fetchStatus=${r.fetchStatus}`);
	unsubscribe();
	focusManager.setFocused(undefined);
}

section('H. window focus refetch');
{
	const client = new QueryClient();
	client.mount();
	const fn = fakeFetcher();
	const observer = new QueryObserver(client, { queryKey: ['h'], queryFn: fn, staleTime: 30_000 });
	const unsubscribe = observer.subscribe(() => {});
	fn.calls[0].resolve('v1');
	await settle();
	focusManager.setFocused(false);
	await advance(10_000);
	focusManager.setFocused(true);
	await settle();
	say(`hidden 10 s, visible (data 10 s old, staleTime 30 s): calls=${fn.calls.length}`);
	focusManager.setFocused(false);
	await advance(30_000);
	focusManager.setFocused(true);
	await settle();
	say(`hidden 30 s more, visible (data 40 s old): calls=${fn.calls.length}`);
	unsubscribe();
	focusManager.setFocused(undefined);

	const unmounted = new QueryClient(); // client.mount() never called
	const fn2 = fakeFetcher();
	const o2 = new QueryObserver(unmounted, { queryKey: ['h2'], queryFn: fn2 });
	const u2 = o2.subscribe(() => {});
	fn2.calls[0].resolve('v1');
	await settle();
	focusManager.setFocused(false);
	focusManager.setFocused(true);
	await settle();
	say(`same on a client whose mount() was never called (staleTime 0): calls=${fn2.calls.length}`);
	u2();
	focusManager.setFocused(undefined);
}

say(`\n${t()} end`);
done();

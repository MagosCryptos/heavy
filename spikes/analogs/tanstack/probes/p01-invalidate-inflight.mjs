// Q1 (R5): a fetch is in flight when invalidateQueries is called. Is it cancelled and replaced,
// or joined? Can a result fetched before the invalidation land as fresh data after it?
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
	done
} from './lib.mjs';

head('p01-invalidate-inflight');

const KEY = ['balance'];
const state = (client) => {
	const q = queryOf(client, KEY);
	if (!q) return 'no query in cache';
	const s = q.state;
	return `data=${s.data} status=${s.status} fetchStatus=${s.fetchStatus} isInvalidated=${s.isInvalidated}`;
};

/** A mounted client with one observed query that already holds 'v1'. */
async function observedWithData({ readsSignal = false, staleTime = 60_000, options = {} } = {}) {
	const client = new QueryClient();
	client.mount();
	const fn = fakeFetcher({ readsSignal });
	const observer = new QueryObserver(client, { queryKey: KEY, queryFn: fn, staleTime, ...options });
	const unsubscribe = observer.subscribe(() => {});
	fn.calls[0].resolve('v1');
	await settle();
	return { client, fn, observer, unsubscribe };
}

// ---------------------------------------------------------------------------------------------
section('A. observed, holds data, a refetch is in flight; then invalidateQueries() (defaults)');
for (const readsSignal of [true, false]) {
	const { client, fn, observer, unsubscribe } = await observedWithData({ readsSignal });
	observer.refetch(); // call 2, "began before the transaction"
	await settle();
	say(
		`[queryFn ${readsSignal ? 'reads' : 'ignores'} the signal] before: calls=${fn.calls.length} ${state(client)}`
	);
	client.invalidateQueries({ queryKey: KEY });
	await settle();
	say(
		`  after invalidateQueries: calls=${fn.calls.length} (call 2 aborted=${fn.calls[1].aborted}) ${state(client)}`
	);
	fn.calls[1].resolve('OLD-from-call-2');
	await settle();
	say(`  call 2 (pre-invalidation) resolves late: ${state(client)}`);
	fn.calls[2].resolve('NEW-from-call-3');
	await settle();
	say(`  call 3 resolves: ${state(client)}`);
	unsubscribe();
}
{
	const { client, fn, observer, unsubscribe } = await observedWithData();
	observer.refetch();
	await settle();
	client.invalidateQueries({ queryKey: KEY });
	await settle();
	fn.calls[2].resolve('NEW-from-call-3');
	await settle();
	fn.calls[1].resolve('OLD-from-call-2');
	await settle();
	say(`[order swapped: call 3 lands first, then call 2] ${state(client)}`);
	unsubscribe();
}

// ---------------------------------------------------------------------------------------------
section('B. observed, NO data yet (first fetch in flight); then invalidateQueries() (defaults)');
for (const staleTime of [60_000, 0]) {
	const client = new QueryClient();
	client.mount();
	const fn = fakeFetcher({ readsSignal: true });
	const observer = new QueryObserver(client, { queryKey: KEY, queryFn: fn, staleTime });
	const unsubscribe = observer.subscribe(() => {});
	await settle();
	say(`[staleTime ${staleTime}] before: calls=${fn.calls.length} ${state(client)}`);
	let invalidationSettled = false;
	client.invalidateQueries({ queryKey: KEY }).then(() => (invalidationSettled = true));
	await settle();
	say(
		`  after invalidateQueries: calls=${fn.calls.length} (call 1 aborted=${fn.calls[0].aborted}) ${state(client)}`
	);
	fn.calls[0].resolve('OLD-from-call-1');
	await settle();
	const r = observer.getCurrentResult();
	say(`  call 1 (pre-invalidation) resolves: calls=${fn.calls.length} ${state(client)}`);
	say(
		`  the promise invalidateQueries returned has settled=${invalidationSettled} (on the read that began before it)`
	);
	say(`  observer shows data=${r.data} isStale=${r.isStale} isFetching=${r.isFetching}`);
	await advance(30_000);
	say(`  30 s later: calls=${fn.calls.length} (no refetch followed)`);
	unsubscribe();
}

// ---------------------------------------------------------------------------------------------
section('C. unobserved query with a fetch in flight; then invalidateQueries()');
{
	const client = new QueryClient();
	client.mount();
	const fn = fakeFetcher();
	client.setQueryData(KEY, 'v1');
	client.prefetchQuery({ queryKey: KEY, queryFn: fn }); // staleTime 0: fetches. call 1, pre-invalidation
	await settle();
	say(`[has data, refetchType default] before: calls=${fn.calls.length} ${state(client)}`);
	client.invalidateQueries({ queryKey: KEY });
	await settle();
	say(`  after invalidateQueries: calls=${fn.calls.length} ${state(client)}`);
	fn.calls[0].resolve('OLD-from-call-1');
	await settle();
	say(`  call 1 (pre-invalidation) resolves: ${state(client)}`);
	const observer = new QueryObserver(client, { queryKey: KEY, queryFn: fn, staleTime: 60_000 });
	const unsubscribe = observer.subscribe(() => {});
	await settle();
	const r = observer.getCurrentResult();
	say(
		`  an observer mounts (staleTime 60 s): calls=${fn.calls.length} data=${r.data} isStale=${r.isStale} isFetching=${r.isFetching}`
	);
	unsubscribe();
}
{
	const client = new QueryClient();
	client.mount();
	const fn = fakeFetcher();
	client.setQueryData(KEY, 'v1');
	client.prefetchQuery({ queryKey: KEY, queryFn: fn });
	await settle();
	client.invalidateQueries({ queryKey: KEY, refetchType: 'all' });
	await settle();
	say(
		`[has data, refetchType 'all'] after invalidateQueries: calls=${fn.calls.length} ${state(client)}`
	);
	fn.calls[0].resolve('OLD-from-call-1');
	await settle();
	say(`  call 1 (pre-invalidation) resolves: ${state(client)}`);
	fn.calls[1]?.resolve('NEW-from-call-2');
	await settle();
	say(`  call 2 resolves: ${state(client)}`);
}
{
	const client = new QueryClient();
	client.mount();
	const fn = fakeFetcher();
	client.prefetchQuery({ queryKey: KEY, queryFn: fn }); // never fetched before: no data
	await settle();
	client.invalidateQueries({ queryKey: KEY, refetchType: 'all' });
	await settle();
	say(
		`[no data, first fetch in flight, refetchType 'all'] after invalidateQueries: calls=${fn.calls.length} ${state(client)}`
	);
	fn.calls[0].resolve('OLD-from-call-1');
	await settle();
	say(`  call 1 (pre-invalidation) resolves: calls=${fn.calls.length} ${state(client)}`);
}
{
	// the observer leaves while its fetch is in flight and the queryFn never read the signal
	const { client, fn, observer, unsubscribe } = await observedWithData({ readsSignal: false });
	observer.refetch();
	await settle();
	unsubscribe();
	await settle();
	say(`[observer left mid-fetch, signal not read] calls=${fn.calls.length} ${state(client)}`);
	client.invalidateQueries({ queryKey: KEY });
	await settle();
	fn.calls[1].resolve('OLD-from-call-2');
	await settle();
	say(`  invalidateQueries, then call 2 (pre-invalidation) resolves: ${state(client)}`);
}
{
	const { client, fn, observer, unsubscribe } = await observedWithData({ readsSignal: true });
	observer.refetch();
	await settle();
	unsubscribe();
	await settle();
	say(
		`[observer left mid-fetch, signal read] call 2 aborted=${fn.calls[1].aborted} ${state(client)}`
	);
}

// ---------------------------------------------------------------------------------------------
section(
	'D. what decides: each trigger, with a fetch (call 2) already in flight on an observed query that holds data'
);
const triggers = {
	// (the promises these return settle only when the refetch does, so none is awaited)
	'invalidateQueries()': ({ client }) => void client.invalidateQueries({ queryKey: KEY }),
	'invalidateQueries({}, { cancelRefetch: false })': ({ client }) =>
		void client.invalidateQueries({ queryKey: KEY }, { cancelRefetch: false }),
	"invalidateQueries({ refetchType: 'none' })": ({ client }) =>
		void client.invalidateQueries({ queryKey: KEY, refetchType: 'none' }),
	'refetchQueries()': ({ client }) => void client.refetchQueries({ queryKey: KEY }),
	'refetchQueries({}, { cancelRefetch: false })': ({ client }) =>
		void client.refetchQueries({ queryKey: KEY }, { cancelRefetch: false }),
	'observer.refetch()': ({ observer }) => void observer.refetch(),
	'observer.refetch({ cancelRefetch: false })': ({ observer }) =>
		void observer.refetch({ cancelRefetch: false }),
	'refetchInterval tick (10 s)': () => advance(10_000),
	'window refocus (staleTime 0)': () => {
		focusManager.setFocused(false);
		focusManager.setFocused(true);
	},
	'reconnect (staleTime 0)': () => {
		onlineManager.setOnline(false);
		onlineManager.setOnline(true);
	},
	'a second observer mounts (staleTime 0)': ({ client, fn }) => {
		new QueryObserver(client, { queryKey: KEY, queryFn: fn, staleTime: 0 }).subscribe(() => {});
	},
	"a second observer mounts (refetchOnMount 'always')": ({ client, fn }) => {
		new QueryObserver(client, { queryKey: KEY, queryFn: fn, refetchOnMount: 'always' }).subscribe(
			() => {}
		);
	},
	'client.fetchQuery({ staleTime: 0 })': ({ client, fn }) => {
		client.fetchQuery({ queryKey: KEY, queryFn: fn, staleTime: 0 }).catch(() => {});
	},
	'client.query({ staleTime: 0 })': ({ client, fn }) => {
		client.query({ queryKey: KEY, queryFn: fn, staleTime: 0 }).catch(() => {});
	}
};
for (const [name, trigger] of Object.entries(triggers)) {
	const interval = name.startsWith('refetchInterval');
	const zeroStale = name.includes('staleTime 0');
	const ctx = await observedWithData({
		readsSignal: true,
		staleTime: zeroStale ? 0 : 60_000,
		options: interval ? { refetchInterval: 10_000 } : {}
	});
	if (interval) {
		await advance(10_000); // first tick starts call 2
	} else {
		ctx.observer.refetch();
		await settle();
	}
	const before = ctx.fn.calls.length;
	await trigger(ctx);
	await settle();
	const replaced = ctx.fn.calls.length > before;
	say(
		`${name.padEnd(52)} -> ${replaced ? 'CANCELS call 2 and starts call 3' : 'JOINS call 2 (no new call)'}; call 2 aborted=${ctx.fn.calls[1].aborted}`
	);
	ctx.unsubscribe();
	focusManager.setFocused(undefined);
}

// ---------------------------------------------------------------------------------------------
section(
	'E. paths by which data fetched BEFORE invalidateQueries is held as not-invalidated AFTER it'
);
{
	const ctx = await observedWithData({ readsSignal: true });
	ctx.observer.refetch();
	await settle();
	ctx.client.invalidateQueries({ queryKey: KEY, refetchType: 'none' });
	await settle();
	say(
		`[E1 refetchType 'none'] after invalidate: calls=${ctx.fn.calls.length} ${state(ctx.client)}`
	);
	ctx.fn.calls[1].resolve('OLD-from-call-2');
	await settle();
	const r = ctx.observer.getCurrentResult();
	say(`  call 2 (pre-invalidation) resolves: ${state(ctx.client)} | observer isStale=${r.isStale}`);
	ctx.unsubscribe();
}
{
	const ctx = await observedWithData({ readsSignal: true });
	ctx.observer.refetch();
	await settle();
	ctx.client.invalidateQueries({ queryKey: KEY }, { cancelRefetch: false });
	await settle();
	ctx.fn.calls[1].resolve('OLD-from-call-2');
	await settle();
	const r = ctx.observer.getCurrentResult();
	say(
		`[E2 cancelRefetch: false] call 2 (pre-invalidation) resolves: calls=${ctx.fn.calls.length} ${state(ctx.client)} | observer isStale=${r.isStale}`
	);
	ctx.unsubscribe();
}
{
	// the only observer is disabled; its fetch was started by hand
	const client = new QueryClient();
	client.mount();
	const fn = fakeFetcher({ readsSignal: true });
	client.setQueryData(KEY, 'v1');
	const observer = new QueryObserver(client, {
		queryKey: KEY,
		queryFn: fn,
		enabled: false,
		staleTime: 60_000
	});
	const unsubscribe = observer.subscribe(() => {});
	observer.refetch();
	await settle();
	client.invalidateQueries({ queryKey: KEY });
	await settle();
	say(
		`[E3 observer with enabled: false] after invalidate: calls=${fn.calls.length} ${state(client)}`
	);
	fn.calls[0].resolve('OLD-from-call-1');
	await settle();
	say(`  call 1 (pre-invalidation) resolves: ${state(client)}`);
	unsubscribe();
}
{
	const client = new QueryClient();
	client.mount();
	const fn = fakeFetcher({ readsSignal: true });
	client.setQueryData(KEY, 'v1');
	const observer = new QueryObserver(client, { queryKey: KEY, queryFn: fn, staleTime: 'static' });
	const unsubscribe = observer.subscribe(() => {});
	observer.refetch();
	await settle();
	client.invalidateQueries({ queryKey: KEY });
	await settle();
	say(`[E4 staleTime: 'static'] after invalidate: calls=${fn.calls.length} ${state(client)}`);
	unsubscribe();
}
say(
	'(B above is E5: first fetch in flight on an observed query; C is E6: unobserved, default refetchType)'
);

// ---------------------------------------------------------------------------------------------
section('F. invalidation while offline / paused');
{
	const ctx = await observedWithData({ readsSignal: true });
	onlineManager.setOnline(false);
	ctx.client.invalidateQueries({ queryKey: KEY });
	await settle();
	say(`[F1 idle, then offline, then invalidate] calls=${ctx.fn.calls.length} ${state(ctx.client)}`);
	onlineManager.setOnline(true);
	await settle();
	say(
		`  back online: calls=${ctx.fn.calls.length} (call 2 began after the invalidation) ${state(ctx.client)}`
	);
	ctx.fn.calls[1].resolve('NEW-from-call-2');
	await settle();
	say(`  call 2 resolves: ${state(ctx.client)}`);
	ctx.unsubscribe();
}
{
	const ctx = await observedWithData({ readsSignal: false });
	ctx.observer.refetch(); // call 2 in flight
	await settle();
	onlineManager.setOnline(false);
	await settle();
	say(
		`[F2 fetch in flight, then offline] ${state(ctx.client)} (an in-flight attempt is not paused)`
	);
	ctx.client.invalidateQueries({ queryKey: KEY });
	await settle();
	say(`  invalidate while offline: calls=${ctx.fn.calls.length} ${state(ctx.client)}`);
	ctx.fn.calls[1].resolve('OLD-from-call-2');
	await settle();
	say(`  call 2 (pre-invalidation) resolves while offline: ${state(ctx.client)}`);
	onlineManager.setOnline(true);
	await settle();
	say(`  back online: calls=${ctx.fn.calls.length} ${state(ctx.client)}`);
	ctx.unsubscribe();
}
{
	// a retry is waiting (paused) when the invalidation arrives
	const ctx = await observedWithData({ readsSignal: false });
	ctx.observer.refetch();
	await settle();
	ctx.fn.calls[1].reject(new Error('boom'));
	await settle();
	onlineManager.setOnline(false);
	await advance(1_000); // the retry delay ends offline: the fetch pauses
	say(`[F3 retry paused offline] calls=${ctx.fn.calls.length} ${state(ctx.client)}`);
	ctx.client.invalidateQueries({ queryKey: KEY });
	await settle();
	onlineManager.setOnline(true);
	await settle();
	say(
		`  invalidate, then online: calls=${ctx.fn.calls.length} ${state(ctx.client)} (call 3 began after the invalidation)`
	);
	ctx.unsubscribe();
}

done();

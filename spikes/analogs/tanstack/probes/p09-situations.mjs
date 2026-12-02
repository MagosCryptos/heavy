// Q9 (R11): the twelve situations a reader of our value can be in, each produced on a TanStack
// observer where it can be, with the whole observer result printed.
import {
	QueryClient,
	QueryObserver,
	keepPreviousData,
	focusManager,
	onlineManager,
	fakeFetcher,
	head,
	say,
	settle,
	advance,
	full,
	queryOf,
	done
} from './lib.mjs';

head('p09-situations');

const show = (title, observer, note) => {
	say(`\n${title}`);
	say(full(observer.getCurrentResult()));
	if (note) say(`     note: ${note}`);
};
const fresh = () => {
	const client = new QueryClient();
	client.mount();
	return client;
};
/** Fail every attempt of the fetch now running, through the default three retries. */
async function failThrough(fn) {
	fn.last().reject(new Error('boom'));
	await settle();
	for (const wait of [1_000, 2_000, 4_000]) {
		await advance(wait);
		fn.last().reject(new Error('boom'));
		await settle();
	}
}

// 1
{
	const client = fresh();
	const fn = fakeFetcher();
	const o = new QueryObserver(client, { queryKey: ['s1'], queryFn: fn, enabled: false });
	const u = o.subscribe(() => {});
	await settle();
	show(
		'(1) nothing asked for  [enabled: false / skipToken, observed]',
		o,
		`calls=${fn.calls.length}`
	);
	u();
}
// 2
{
	const client = fresh();
	const fn = fakeFetcher();
	const o = new QueryObserver(client, { queryKey: ['s2'], queryFn: fn });
	await settle();
	show(
		'(2) asked for, never read, nobody watches  [observer made, never subscribed]',
		o,
		`calls=${fn.calls.length}; same fields as (1) except isEnabled and isStale`
	);
}
// 3
{
	const client = fresh();
	const fn = fakeFetcher();
	const o = new QueryObserver(client, { queryKey: ['s3'], queryFn: fn });
	const u = o.subscribe(() => {});
	await settle();
	show('(3) first read running', o);
	u();
}
// 4
say(
	'\n(4) waiting for typing to stop\n     not producible: query-core has no debounce (p05-keychange D: one fetch per key)'
);
// 5
{
	const client = fresh();
	const fn = fakeFetcher();
	const o = new QueryObserver(client, { queryKey: ['s5'], queryFn: fn, staleTime: 30_000 });
	const u = o.subscribe(() => {});
	fn.calls[0].resolve('v1');
	await settle();
	show('(5a) a value, no read running, within staleTime', o);
	await advance(30_001);
	show(
		'(5b) a value, no read running, older than staleTime',
		o,
		'isStale is the only field that moved'
	);
	u();

	const fn2 = fakeFetcher();
	const o2 = new QueryObserver(client, { queryKey: ['s5c'], queryFn: fn2, staleTime: 30_000 });
	const u2 = o2.subscribe(() => {});
	fn2.calls[0].resolve('v1');
	await settle();
	void client.invalidateQueries({ queryKey: ['s5c'], refetchType: 'none' });
	await settle();
	show(
		"(5c) a value, no read running, invalidated since (refetchType 'none')",
		o2,
		`the reason is only on the query: query.state.isInvalidated=${queryOf(client, ['s5c']).state.isInvalidated}; the result is field for field (5b)`
	);
	u2();
}
// 6
{
	const client = fresh();
	const fn = fakeFetcher();
	const o = new QueryObserver(client, { queryKey: ['s6'], queryFn: fn, staleTime: 30_000 });
	const u = o.subscribe(() => {});
	fn.calls[0].resolve('v1');
	await settle();
	void o.refetch();
	await settle();
	show('(6) a value, a newer read running', o);
	u();
}
// 7
{
	const client = fresh();
	const fn = fakeFetcher();
	const options = (k) => ({ queryKey: ['s7', k], queryFn: fn, placeholderData: keepPreviousData });
	const o = new QueryObserver(client, options('a'));
	const u = o.subscribe(() => {});
	fn.calls[0].resolve('value-of-a');
	await settle();
	o.setOptions(options('b'));
	await settle();
	show(
		'(7) a value carried over from other arguments, its own read running',
		o,
		'status is success and isLoading false although key b has never been read; dataUpdatedAt is 0'
	);
	u();
}
// 8
{
	const client = fresh();
	const fn = fakeFetcher();
	const o = new QueryObserver(client, { queryKey: ['s8'], queryFn: fn });
	const u = o.subscribe(() => {});
	await settle();
	await failThrough(fn);
	show('(8) failed, nothing to show, no read running', o);

	// 9b: a new fetch on the errored query
	void o.refetch();
	await settle();
	show(
		'(9b) failed, nothing to show, a new read running  [refetch after the error]',
		o,
		'the error is wiped when the fetch starts: field for field (3)'
	);
	u();
}
// 9a
{
	const client = fresh();
	const fn = fakeFetcher();
	const o = new QueryObserver(client, { queryKey: ['s9'], queryFn: fn });
	const u = o.subscribe(() => {});
	await settle();
	fn.calls[0].reject(new Error('boom'));
	await settle();
	show(
		'(9a) first read failing, a retry of the same fetch waiting or running',
		o,
		'not yet an error: error is null, the failure is in failureCount / failureReason'
	);
	u();
}
// 10, 11
{
	const client = fresh();
	const fn = fakeFetcher();
	const o = new QueryObserver(client, { queryKey: ['s10'], queryFn: fn, staleTime: 30_000 });
	const u = o.subscribe(() => {});
	fn.calls[0].resolve('v1');
	await settle();
	void o.refetch();
	await settle();
	fn.last().reject(new Error('boom'));
	await settle();
	show(
		'(11a) a value shown, its refetch failing, a retry of the same fetch waiting or running',
		o,
		'error is still null; field for field (6) except failureCount / failureReason'
	);
	for (const wait of [1_000, 2_000, 4_000]) {
		await advance(wait);
		fn.last().reject(new Error('boom'));
		await settle();
	}
	show('(10) failed, older value shown, no read running', o);
	void o.refetch();
	await settle();
	show(
		'(11b) failed, older value shown, a new read running  [refetch after the error]',
		o,
		'here the error is kept while fetching (the query holds data)'
	);
	u();
}
// 12
{
	const client = fresh();
	const fn = fakeFetcher();
	const o = new QueryObserver(client, { queryKey: ['s12'], queryFn: fn, staleTime: 30_000 });
	const u = o.subscribe(() => {});
	fn.calls[0].resolve('terms');
	await settle();
	void client.resetQueries({ queryKey: ['s12'] });
	await settle();
	show(
		'(12) terms dropped, nothing to show  [resetQueries]',
		o,
		'field for field (3): the refetch begins in the same tick (a listener is handed pending/idle and then pending/fetching in one flush: p06 A)'
	);
	u();
}
// what TanStack shows that has no place among the twelve
{
	const client = fresh();
	onlineManager.setOnline(false);
	const fn = fakeFetcher();
	const o = new QueryObserver(client, { queryKey: ['p1'], queryFn: fn });
	const u = o.subscribe(() => {});
	await settle();
	show(
		'(extra) first read wanted but paused: offline',
		o,
		'isLoading is false: pending and not fetching'
	);
	u();
	onlineManager.setOnline(true);

	const fn2 = fakeFetcher();
	const o2 = new QueryObserver(client, { queryKey: ['p2'], queryFn: fn2 });
	const u2 = o2.subscribe(() => {});
	focusManager.setFocused(false);
	fn2.calls[0].reject(new Error('boom'));
	await advance(5_000);
	show('(extra) a retry paused because the tab is hidden', o2);
	u2();
	focusManager.setFocused(undefined);
}

done();

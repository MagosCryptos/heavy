// Q3 (R4): staleTime, isStale, refetchOnMount, and staleTime Infinity / 'static' under
// invalidateQueries.
import {
	QueryClient,
	QueryObserver,
	fakeFetcher,
	head,
	section,
	say,
	settle,
	advance,
	queryOf,
	done
} from './lib.mjs';

head('p03-stale');

async function seeded(key, options = {}) {
	const client = new QueryClient();
	client.mount();
	const fn = fakeFetcher();
	const observer = new QueryObserver(client, { queryKey: key, queryFn: fn, ...options });
	const unsubscribe = observer.subscribe(() => {});
	fn.calls[0].resolve('v1');
	await settle();
	return { client, fn, observer, unsubscribe };
}

section('A. isStale over time');
{
	const { observer, unsubscribe } = await seeded(['a0']);
	say(
		`default staleTime (0), right after the fetch: isStale=${observer.getCurrentResult().isStale}`
	);
	unsubscribe();
}
{
	const { observer, fn, unsubscribe } = await seeded(['a1'], { staleTime: 30_000 });
	say(`staleTime 30 s, right after the fetch: isStale=${observer.getCurrentResult().isStale}`);
	await advance(29_999);
	say(`  29.999 s later: isStale=${observer.getCurrentResult().isStale}`);
	await advance(2);
	say(
		`  30.001 s later: isStale=${observer.getCurrentResult().isStale} calls=${fn.calls.length} (turning stale starts no fetch)`
	);
	unsubscribe();
}

section('B. a second observer mounts: refetchOnMount against the age of the data');
const cases = [
	['staleTime 0 (default), refetchOnMount default', {}, 0],
	['staleTime 30 s, data 10 s old', { staleTime: 30_000 }, 10_000],
	['staleTime 30 s, data 31 s old', { staleTime: 30_000 }, 31_000],
	[
		'staleTime 30 s, data 31 s old, refetchOnMount false',
		{ staleTime: 30_000, refetchOnMount: false },
		31_000
	],
	[
		"staleTime 30 s, data 10 s old, refetchOnMount 'always'",
		{ staleTime: 30_000, refetchOnMount: 'always' },
		10_000
	],
	['staleTime Infinity, data 1 h old', { staleTime: Infinity }, 3_600_000],
	[
		"staleTime 'static', data 1 h old, refetchOnMount 'always'",
		{ staleTime: 'static', refetchOnMount: 'always' },
		3_600_000
	]
];
for (const [name, options, age] of cases) {
	// gcTime Infinity: with the default (5 min) the hour-old query would be collected, not stale
	const { client, fn, unsubscribe } = await seeded(['b'], { ...options, gcTime: Infinity });
	unsubscribe();
	await advance(age);
	const second = new QueryObserver(client, { queryKey: ['b'], queryFn: fn, ...options });
	const un2 = second.subscribe(() => {});
	await settle();
	const r = second.getCurrentResult();
	say(
		`${name.padEnd(58)} -> refetch on mount: ${fn.calls.length > 1} (isStale=${r.isStale}, data shown at once=${r.data})`
	);
	un2();
}

section("C. invalidateQueries against staleTime Infinity and 'static' (observed)");
for (const staleTime of [Infinity, 'static']) {
	const { client, fn, observer, unsubscribe } = await seeded(['c'], { staleTime });
	client.invalidateQueries({ queryKey: ['c'] });
	await settle();
	const r = observer.getCurrentResult();
	say(
		`staleTime ${String(staleTime)}: refetched=${fn.calls.length > 1} isInvalidated=${queryOf(client, ['c']).state.isInvalidated} observer isStale=${r.isStale} isFetching=${r.isFetching}`
	);
	if (staleTime === 'static') {
		void client.refetchQueries({ queryKey: ['c'] });
		await settle();
		say(`  refetchQueries(): refetched=${fn.calls.length > 1}`);
		void observer.refetch();
		await settle();
		say(`  observer.refetch(): refetched=${fn.calls.length > 1}`);
		void client.resetQueries({ queryKey: ['c'] });
		await settle();
		say(`  resetQueries(): calls=${fn.calls.length} data=${observer.getCurrentResult().data}`);
	}
	unsubscribe();
}

section(
	"D. unobserved, staleTime 'static' on the observer that left; then invalidate and mount again"
);
{
	const { client, fn, unsubscribe } = await seeded(['d'], { staleTime: 'static' });
	unsubscribe();
	client.invalidateQueries({ queryKey: ['d'] });
	await settle();
	say(
		`invalidated while unobserved: isInvalidated=${queryOf(client, ['d']).state.isInvalidated} calls=${fn.calls.length}`
	);
	const second = new QueryObserver(client, { queryKey: ['d'], queryFn: fn, staleTime: 'static' });
	const un2 = second.subscribe(() => {});
	await settle();
	say(
		`mounts again with 'static': calls=${fn.calls.length} isStale=${second.getCurrentResult().isStale}`
	);
	un2();
	const third = new QueryObserver(client, { queryKey: ['d'], queryFn: fn, staleTime: Infinity });
	const un3 = third.subscribe(() => {});
	await settle();
	say(
		`mounts again with Infinity: calls=${fn.calls.length} isStale=${third.getCurrentResult().isStale}`
	);
	un3();
}

section('E. imperative reads against staleTime');
{
	const { client, fn, unsubscribe } = await seeded(['e'], { staleTime: 30_000 });
	unsubscribe();
	const a = await client.query({ queryKey: ['e'], queryFn: fn, staleTime: 30_000 });
	say(`client.query({ staleTime: 30 s }) on fresh data: returned ${a}, calls=${fn.calls.length}`);
	client.invalidateQueries({ queryKey: ['e'] });
	const pending = client.query({ queryKey: ['e'], queryFn: fn, staleTime: Infinity });
	await settle();
	say(
		`after invalidateQueries, client.query({ staleTime: Infinity }): calls=${fn.calls.length} (an invalidated query is stale whatever the staleTime)`
	);
	fn.calls[1].resolve('v2');
	say(`  it resolves with ${await pending}`);
	client.invalidateQueries({ queryKey: ['e'] });
	const s = await client.query({ queryKey: ['e'], queryFn: fn, staleTime: 'static' });
	say(
		`after invalidateQueries, client.query({ staleTime: 'static' }): returned ${s}, calls=${fn.calls.length} ('static' reads what is held even when invalidated)`
	);
}

done();

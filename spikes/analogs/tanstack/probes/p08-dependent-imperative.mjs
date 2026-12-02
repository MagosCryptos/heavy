// Q8 (R10): a query that waits for another (enabled, skipToken), and the imperative forms:
// query, fetchQuery, ensureQueryData, prefetchQuery.
import {
	QueryClient,
	QueryObserver,
	skipToken,
	fakeFetcher,
	head,
	section,
	say,
	settle,
	brief,
	core,
	done
} from './lib.mjs';

head('p08-dependent-imperative');

section('A. a query whose arguments come from another query');
for (const style of ['enabled', 'skipToken']) {
	const client = new QueryClient();
	client.mount();
	const accountFn = fakeFetcher();
	const balanceFn = fakeFetcher();
	const account = new QueryObserver(client, { queryKey: ['account'], queryFn: accountFn });
	const balanceOptions = (address) =>
		style === 'enabled'
			? { queryKey: ['balance', address], queryFn: balanceFn, enabled: address !== undefined }
			: { queryKey: ['balance', address], queryFn: address !== undefined ? balanceFn : skipToken };
	const balance = new QueryObserver(client, balanceOptions(undefined));
	const ua = account.subscribe((r) => {
		// the adapter's job: hand the dependent observer its new options when the first one lands
		balance.setOptions(balanceOptions(r.data));
	});
	const ub = balance.subscribe(() => {});
	await settle();
	const r = balance.getCurrentResult();
	say(
		`[${style}] before the account lands: balance calls=${balanceFn.calls.length} | ${brief(r)} isEnabled=${r.isEnabled} isLoading=${r.isLoading} isPending=${r.isPending}`
	);
	accountFn.calls[0].resolve('0xabc');
	await settle();
	say(
		`  the account lands: balance calls=${balanceFn.calls.length} | ${brief(balance.getCurrentResult())}`
	);
	ua();
	ub();
}
{
	const client = new QueryClient();
	client.mount();
	const fn = fakeFetcher();
	const disabled = new QueryObserver(client, { queryKey: ['x'], queryFn: fn, enabled: false });
	const u = disabled.subscribe(() => {});
	void client.invalidateQueries({ queryKey: ['x'] });
	void client.refetchQueries({ queryKey: ['x'] });
	await settle();
	say(`enabled: false ignores invalidateQueries and refetchQueries: calls=${fn.calls.length}`);
	void disabled.refetch();
	await settle();
	say(`  but observer.refetch() fetches: calls=${fn.calls.length}`);
	u();
	const skipped = new QueryObserver(client, { queryKey: ['y'], queryFn: skipToken, retry: false });
	const u2 = skipped.subscribe(() => {});
	const outcome = await skipped
		.refetch()
		.then((r) => `status=${r.status} error=${r.error?.message}`);
	say(`  observer.refetch() with skipToken: ${outcome}`);
	u2();
}

section('B. which imperative methods the pinned version has');
{
	const client = new QueryClient();
	for (const name of [
		'query',
		'infiniteQuery',
		'fetchQuery',
		'prefetchQuery',
		'ensureQueryData',
		'fetchInfiniteQuery'
	]) {
		say(`typeof queryClient.${name} = ${typeof client[name]}`);
	}
	const pkg = await import('@tanstack/query-core/package.json', { with: { type: 'json' } });
	say(
		`@tanstack/query-core version ${pkg.default.version}; exports skipToken=${typeof core.skipToken}`
	);
}

section('C. imperative reads against what the cache holds (staleTime is the knob)');
async function scenario(label, act) {
	const client = new QueryClient();
	client.mount();
	const fn = fakeFetcher();
	client.setQueryData(['c'], 'held'); // held, and with the default staleTime 0 already stale
	const promise = act(client, fn);
	await settle();
	const began = fn.calls.length;
	fn.calls[0]?.resolve('read-now');
	const value = await promise;
	say(`${label.padEnd(62)} -> began a read: ${began > 0}; resolves with ${value}`);
}
await scenario('query({})  (staleTime 0)', (c, fn) => c.query({ queryKey: ['c'], queryFn: fn }));
await scenario('query({ staleTime: 60 s })', (c, fn) =>
	c.query({ queryKey: ['c'], queryFn: fn, staleTime: 60_000 })
);
await scenario("query({ staleTime: 'static' })", (c, fn) =>
	c.query({ queryKey: ['c'], queryFn: fn, staleTime: 'static' })
);
await scenario('fetchQuery({})  (deprecated)', (c, fn) =>
	c.fetchQuery({ queryKey: ['c'], queryFn: fn })
);
await scenario('ensureQueryData({})  (deprecated)', (c, fn) =>
	c.ensureQueryData({ queryKey: ['c'], queryFn: fn })
);
await scenario('ensureQueryData({ revalidateIfStale: true })  (deprecated)', (c, fn) =>
	c.ensureQueryData({ queryKey: ['c'], queryFn: fn, revalidateIfStale: true })
);
await scenario('prefetchQuery({})  (deprecated)', (c, fn) =>
	c.prefetchQuery({ queryKey: ['c'], queryFn: fn })
);
{
	const client = new QueryClient();
	const fn = fakeFetcher();
	const promise = client.query({ queryKey: ['empty'], queryFn: fn, staleTime: 'static' });
	await settle();
	fn.calls[0].resolve('first');
	say(
		`query({ staleTime: 'static' }) with nothing held                  -> began a read: ${fn.calls.length > 0}; resolves with ${await promise}`
	);
}

section(
	'D. "wait for the value as it is now": an imperative read while a read is already in flight'
);
{
	const client = new QueryClient();
	client.mount();
	const fn = fakeFetcher();
	const observer = new QueryObserver(client, { queryKey: ['d'], queryFn: fn });
	const u = observer.subscribe(() => {});
	fn.calls[0].resolve('v1');
	await settle();
	void observer.refetch(); // call 2: began earlier
	await settle();
	const viaQuery = client.query({ queryKey: ['d'], queryFn: fn, staleTime: 0 });
	await settle();
	say(
		`query({ staleTime: 0 }) during call 2: calls=${fn.calls.length} (it joins the read that began earlier)`
	);
	fn.calls[1].resolve('from-the-earlier-read');
	say(`  it resolves with ${await viaQuery}`);
	void observer.refetch();
	await settle();
	const before = fn.calls.length;
	const viaRefetch = client.refetchQueries({ queryKey: ['d'], exact: true });
	await settle();
	say(
		`refetchQueries() during a read: calls ${before} -> ${fn.calls.length} (the earlier read is cancelled, a new one begins)`
	);
	fn.last().resolve('read-anew');
	await viaRefetch;
	say(
		`  it resolves with nothing (Promise<void>); the value is then read from the cache: ${client.getQueryData(['d'])}`
	);
	u();
}

section('E. imperative reads make no observer');
{
	const client = new QueryClient();
	client.mount();
	const fn = fakeFetcher();
	const p = client.query({ queryKey: ['e'], queryFn: fn });
	await settle();
	fn.calls[0].resolve('v');
	await p;
	const q = client.getQueryCache().find({ queryKey: ['e'] });
	say(
		`after client.query(): observers=${q.getObserversCount()} gcTime=${q.gcTime} ms (kept, unobserved, until collected)`
	);
}

done();

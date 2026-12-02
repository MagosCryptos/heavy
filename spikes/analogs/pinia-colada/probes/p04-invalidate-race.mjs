// R5. A fetch is in flight when the app invalidates. Who wins?
import { advance, fetcher, flush, fmt, head, outcome, say, see, seeEntry, setup } from './lib.mjs';
import { useQuery } from '@pinia/colada';

console.log('PROBE p04-invalidate-race');

/** An active entry holding 'v1' (fresh), read through `q`. */
async function activeWithData(options = {}) {
	const ctx = setup();
	const f = fetcher();
	const user = ctx.inScope(() => useQuery({ key: ['k'], query: f.fn, ...options }));
	await flush();
	f.calls[0].resolve('v1');
	await flush();
	return { ...ctx, f, q: user.ret, scope: user.scope, entry: ctx.queryCache.get(['k']) };
}

head('A. active entry, fetch #2 in flight, then invalidateQueries');
{
	const { f, q, entry, queryCache } = await activeWithData();
	await advance(6_000); // stale now
	const p2 = await outcome(q.refresh()); // fetch #2: begun before the "mutation"
	say('fetch #2 started', see(q, entry));
	const pending2 = entry.pending;
	const inv = await outcome(queryCache.invalidateQueries({ key: ['k'] }));
	say('invalidateQueries called: #2 signal aborted', String(f.calls[1].signal.aborted));
	say('  a third call was made', String(f.calls.length === 3));
	say('  entry.pending is a new object', String(entry.pending !== pending2));
	say('  reader', see(q, entry));
	f.calls[1].resolve('OLD (begun before the invalidation)');
	await flush();
	say('#2 resolves late', see(q, entry));
	say('  the promise of the refresh() that started #2', p2());
	say('  the promise of invalidateQueries', inv());
	f.calls[2].resolve('NEW');
	await flush();
	say('#3 resolves', see(q, entry));
	say('  the promise of invalidateQueries', inv());
}

head('B. the same, #3 resolves before #2');
{
	const { f, q, entry, queryCache } = await activeWithData();
	await advance(6_000);
	q.refresh();
	await flush();
	queryCache.invalidateQueries({ key: ['k'] });
	await flush();
	f.calls[2].resolve('NEW');
	await flush();
	say('#3 resolved', see(q, entry));
	f.calls[1].resolve('OLD');
	await flush();
	say('#2 resolved after it', see(q, entry));
}

head('C. the query function honours the signal (rejects with the abort reason)');
{
	const ctx = setup();
	const calls = [];
	const query = ({ signal }) =>
		new Promise((resolve, reject) => {
			calls.push({ resolve });
			signal.addEventListener('abort', () => reject(signal.reason));
		});
	const user = ctx.inScope(() => useQuery({ key: ['k'], query }));
	await flush();
	const entry = ctx.queryCache.get(['k']);
	const first = await outcome(ctx.queryCache.refresh(entry));
	ctx.queryCache.invalidateQueries({ key: ['k'] });
	await flush();
	say('reader after the invalidation', see(user.ret, entry));
	say('queryCache.refresh(entry) that had joined #1', first());
	calls[1].resolve('NEW');
	await flush();
	say('#2 resolves', see(user.ret, entry));
}

head('D. inactive entry with a fetch in flight (a prefetch: queryCache.fetch(entry), no consumer)');
{
	const { queryCache } = setup();
	const f = fetcher();
	const entry = queryCache.ensure({ key: ['k'], query: f.fn });
	const p1 = await outcome(queryCache.fetch(entry));
	say(
		'prefetch started',
		`status=${entry.state.value.status} asyncStatus=${entry.asyncStatus.value} ${seeEntry(entry)}`
	);
	const inv = await outcome(queryCache.invalidateQueries({ key: ['k'] }));
	say(
		'invalidateQueries',
		`status=${entry.state.value.status} asyncStatus=${entry.asyncStatus.value} ${seeEntry(entry)}`
	);
	say('  calls made', String(f.calls.length) + ` | #1 aborted: ${f.calls[0].signal.aborted}`);
	say('  the promise of invalidateQueries', inv());
	f.calls[0].resolve('OLD');
	await flush();
	say(
		'#1 resolves late',
		`status=${entry.state.value.status} data=${fmt(entry.state.value.data)} ${seeEntry(entry)}`
	);
	say('  the promise of queryCache.fetch(entry)', p1());
}

head('E. inactive entry holding data, a fetch in flight, invalidateQueries');
{
	const { f, scope, entry, queryCache, inScope } = await activeWithData();
	scope.stop();
	await advance(6_000);
	queryCache.fetch(entry).catch(() => {});
	await flush();
	queryCache.invalidateQueries({ key: ['k'] });
	await flush();
	f.calls[1].resolve('OLD');
	await flush();
	say(
		'#2 resolves after the invalidation',
		`data=${fmt(entry.state.value.data)} ${seeEntry(entry)}`
	);
	const again = inScope(() => useQuery({ key: ['k'], query: f.fn }));
	say('a new user, same tick', see(again.ret, entry));
	say('  calls made', String(f.calls.length));
	f.calls[2].resolve('NEW');
	await flush();
	say('#3 resolves', see(again.ret, entry));
}

head('F. queryCache.invalidate(entry) alone (no refetch), active entry, fetch in flight');
{
	const { f, q, entry, queryCache } = await activeWithData();
	await advance(6_000);
	q.refresh();
	await flush();
	queryCache.invalidate(entry);
	await flush();
	say('invalidate(entry)', see(q, entry));
	f.calls[1].resolve('OLD');
	await advance(60_000);
	say('#2 resolves; 60 s later', see(q, entry) + ` calls=${f.calls.length}`);
}

head('G. refresh() with a fetch already in flight');
{
	const { f, q, entry } = await activeWithData();
	await advance(6_000);
	const r1 = await outcome(q.refresh());
	const r2 = await outcome(q.refresh());
	say('stale, two refresh() calls: fetches', String(f.calls.length - 1));
	f.calls[1].resolve('v2');
	await flush();
	say('  first', r1());
	say('  second', r2());
	// fresh now; refetch() starts one although fresh; refresh() during it
	const r3 = await outcome(q.refetch());
	const r4 = await outcome(q.refresh());
	say('fresh, refetch() in flight, then refresh(): fetches so far', String(f.calls.length));
	say('  refresh() returned at once, with what is held', r4());
	say('  refetch() still', r3());
	f.calls[2].resolve('v3');
	await flush();
	say('  refetch() then', r3());
	void entry;
}

head('H. refetch() with a fetch already in flight');
{
	const { f, q, entry } = await activeWithData();
	await advance(6_000);
	const r1 = await outcome(q.refresh());
	const r2 = await outcome(q.refetch());
	say(
		'refresh() then refetch(): calls',
		`${f.calls.length - 1} | #2 aborted: ${f.calls[1].signal.aborted}`
	);
	f.calls[1].resolve('from #2');
	await flush();
	say('#2 resolves', see(q, entry));
	say('  refresh() (had started #2)', r1());
	f.calls[2].resolve('from #3');
	await flush();
	say('#3 resolves', see(q, entry));
	say('  refetch()', r2());
}

head('I. no invalidation: the app only calls refresh() after its write');
{
	const { f, q, entry } = await activeWithData();
	await advance(6_000);
	q.refresh(); // begun before the write
	await flush();
	// ... the write happens on the server here ...
	const r = await outcome(q.refresh()); // the app asks for fresh data after the write
	say(
		'refresh() after the write: calls',
		String(f.calls.length - 1) + ' (joined the one begun before)'
	);
	f.calls[1].resolve('READ BEFORE THE WRITE');
	await flush();
	say('it lands', see(q, entry));
	say('  refresh() after the write', r());
}

head('J. setQueryData while a fetch is in flight (an optimistic update without cancelQueries)');
{
	const { f, q, entry, queryCache } = await activeWithData();
	await advance(6_000);
	q.refresh();
	await flush();
	queryCache.setQueryData(['k'], 'OPTIMISTIC');
	say('setQueryData', see(q, entry));
	f.calls[1].resolve('READ BEFORE THE WRITE');
	await flush();
	say('the fetch lands', see(q, entry));
}

head('K. active but enabled: false');
{
	const ctx = setup();
	const f = fetcher();
	const user = ctx.inScope(() => useQuery({ key: ['k'], query: f.fn, enabled: false }));
	await flush();
	say('calls with enabled: false', String(f.calls.length));
	user.ret.refetch();
	await flush();
	f.calls[0].resolve('v1');
	await flush();
	const entry = ctx.queryCache.get(['k']);
	ctx.queryCache.invalidateQueries({ key: ['k'] }, 'all');
	await flush();
	say(
		"invalidateQueries(filter, 'all') on a disabled entry: calls",
		String(f.calls.length) + ' | ' + seeEntry(entry)
	);
}

head('L. what decides: the identity of entry.pending');
{
	const { f, q, entry } = await activeWithData();
	await advance(6_000);
	q.refetch();
	await flush();
	const first = entry.pending;
	await advance(1_000);
	q.refetch();
	await flush();
	say(
		'two refetches 1 s apart: pending.when',
		`first t+${first.when - 1_700_000_000_000}, second t+${entry.pending.when - 1_700_000_000_000}`
	);
	say('first !== entry.pending', String(first !== entry.pending));
	say('entry.when (data time) is unchanged until one lands', seeEntry(entry));
}
process.exit(0);

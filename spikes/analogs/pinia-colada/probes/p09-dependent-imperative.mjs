// R10. A query whose key comes from another query's data, and the imperative forms.
import { advance, fetcher, flush, fmt, head, outcome, say, see, seeEntry, setup } from './lib.mjs';
import { useQuery } from '@pinia/colada';

console.log('PROBE p09-dependent-imperative');

head('a query whose key and enabled depend on another query');
{
	const { inScope, queryCache } = setup();
	const fa = fetcher();
	const fb = fetcher();
	const keysAsked = [];
	const { ret } = inScope(() => {
		const a = useQuery({ key: ['account'], query: fa.fn });
		const b = useQuery({
			key: () => ['troves', a.data.value?.address ?? null],
			enabled: () => !!a.data.value,
			query: (ctx) => (keysAsked.push(ctx.entry.keyHash), fb.fn(ctx))
		});
		return { a, b };
	});
	await flush();
	say('a loading: b', see(ret.b));
	say(
		'  entries',
		queryCache
			.getEntries()
			.map((e) => e.keyHash)
			.join('  ')
	);
	say('  fetches of b', String(fb.calls.length));
	fa.calls[0].resolve({ address: '0xabc' });
	await flush();
	say('a landed: b', see(ret.b));
	say('  b asked for', keysAsked.join(' '));
	fb.calls[0].resolve(['trove 1']);
	await flush();
	say('b landed', see(ret.b));
	say(
		'  entries',
		queryCache
			.getEntries()
			.map((e) => `${e.keyHash} active=${e.active} status=${e.state.value.status}`)
			.join('  ')
	);
	// a refetches and brings another address
	ret.a.refetch();
	await flush();
	say('a refetching: b still shows', fmt(ret.b.data.value));
	fa.calls[1].resolve({ address: '0xdef' });
	await flush();
	say('a brought another address: b', see(ret.b));
	say('  b asked for', keysAsked.join(' '));
}

head('enabled: false, then true');
{
	const { inScope } = setup();
	const f = fetcher();
	const { ref } = await import('vue');
	const on = ref(false);
	const { ret: q } = inScope(() => useQuery({ key: ['k'], query: f.fn, enabled: on }));
	await flush();
	say('disabled', see(q) + ` | fetches ${f.calls.length}`);
	on.value = true;
	await flush();
	say('enabled', see(q) + ` | fetches ${f.calls.length}`);
	on.value = false;
	await flush();
	say('disabled again while loading: aborted', String(f.calls[0].signal.aborted) + ' | ' + see(q));
}

head('what each imperative form returns');
{
	const { inScope, queryCache } = setup();
	const f = fetcher();
	const { ret: q } = inScope(() => useQuery({ key: ['k'], query: f.fn }));
	await flush();
	f.calls[0].resolve('v1');
	await flush();
	const entry = queryCache.get(['k']);
	say('fresh entry:');
	say('  q.refresh()', (await outcome(q.refresh()))() + ` | fetches ${f.calls.length}`);
	say(
		'  queryCache.refresh(entry)',
		(await outcome(queryCache.refresh(entry)))() + ` | fetches ${f.calls.length}`
	);
	const r = await outcome(q.refetch());
	say('  q.refetch()', r() + ` | fetches ${f.calls.length}`);
	f.calls[1].resolve('v2');
	await flush();
	say('  q.refetch() once it lands', r());
	const c = await outcome(queryCache.fetch(entry));
	f.calls[2].reject(new Error('boom'));
	await flush();
	say('  queryCache.fetch(entry) that fails', c());
	const d = await outcome(queryCache.refresh(entry));
	f.calls[3].reject(new Error('boom again'));
	await flush();
	say('  queryCache.refresh(entry) on an error entry that fails again', d());
	const e = await outcome(q.refresh());
	f.calls[4].reject(new Error('boom 3'));
	await flush();
	say('  q.refresh() that fails', e());
	const g = await outcome(q.refresh(true));
	f.calls[5].reject(new Error('boom 4'));
	await flush();
	say('  q.refresh(true) that fails', g());
}

head('ensure: an entry, no fetch');
{
	const { queryCache } = setup();
	const f = fetcher();
	const entry = queryCache.ensure({ key: ['k'], query: f.fn });
	await flush();
	say(
		'queryCache.ensure(options)',
		`status=${entry.state.value.status} ${seeEntry(entry)} | fetches ${f.calls.length}`
	);
	const r = await outcome(queryCache.refresh(entry));
	f.calls[0].resolve('prefetched');
	await flush();
	say('queryCache.refresh(entry) (the prefetch recipe)', r());
	await advance(300_000);
	say('an entry nobody uses, gcTime after its data', String(queryCache.get(['k']) !== undefined));
}

head('an entry made by setQueryData only (no options)');
{
	const { queryCache } = setup();
	queryCache.setQueryData(['k'], 'seeded');
	const entry = queryCache.get(['k']);
	say(
		'entry',
		`status=${entry.state.value.status} data=${fmt(entry.state.value.data)} ${seeEntry(entry)} options=${entry.options}`
	);
	say('queryCache.fetch(entry)', (await outcome(queryCache.fetch(entry)))().slice(0, 150));
	const inv = await outcome(queryCache.invalidateQueries({ key: ['k'] }, 'all'));
	say("invalidateQueries(filter, 'all')", inv());
}

head('"the value as it is now" and "what is held, or wait for one"');
{
	const { inScope, queryCache } = setup();
	const f = fetcher();
	const { ret: q } = inScope(() => useQuery({ key: ['k'], query: f.fn }));
	await flush();
	const entry = queryCache.get(['k']);
	// held-or-wait while the first fetch is in flight: refresh joins it
	const held = await outcome(queryCache.refresh(entry));
	say('refresh(entry) during the first fetch: new fetches', String(f.calls.length - 1));
	f.calls[0].resolve('v1');
	await flush();
	say('  it resolves with', held());
	// always-a-new-read: fetch
	const now = await outcome(queryCache.fetch(entry));
	say('fetch(entry) while fresh: new fetches', String(f.calls.length - 1));
	f.calls[1].resolve('v2');
	await flush();
	say('  it resolves with', now());
	void q;
}
process.exit(0);

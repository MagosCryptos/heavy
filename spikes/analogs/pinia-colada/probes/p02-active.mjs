// R2. What makes an entry active, what happens when nothing uses it.
import { advance, fetcher, flush, fmt, head, say, see, seeEntry, setup, t } from './lib.mjs';
import { computed, effectScope, ref } from 'vue';
import { defineStore } from 'pinia';
import { useQuery, useQueryState } from '@pinia/colada';

console.log('PROBE p02-active');

head('useQuery in an effect scope: active while the scope lives');
{
	const { inScope, queryCache } = setup();
	const f = fetcher();
	const a = inScope(() => useQuery({ key: ['k'], query: f.fn }));
	say('same tick as useQuery()', see(a.ret, queryCache.get(['k'])));
	say('fetches started in the same tick', String(f.calls.length));
	f.calls[0].resolve('v1');
	await flush();
	const entry = queryCache.get(['k']);
	say('landed', see(a.ret, entry));
	a.scope.stop();
	say('scope stopped', seeEntry(entry) + ` gcTimeout set: ${entry.gcTimeout !== undefined}`);
	await advance(299_999);
	say(`t+${t()} still in the cache`, String(queryCache.get(['k']) === entry));
	await advance(1);
	say(
		`t+${t()} (gcTime 300 000 after the last user left) in the cache`,
		String(queryCache.get(['k']) === entry)
	);
}

head('the last user leaves while a fetch is in flight');
{
	const { inScope, queryCache } = setup();
	const f = fetcher();
	const a = inScope(() => useQuery({ key: ['k'], query: f.fn }));
	await flush();
	const entry = queryCache.get(['k']);
	a.scope.stop();
	say('scope stopped: signal aborted', String(f.calls[0].signal.aborted));
	say('entry', `asyncStatus=${entry.asyncStatus.value} ` + seeEntry(entry));
	f.calls[0].resolve('landed though aborted');
	await flush();
	say(
		'the query function ignores the signal and resolves',
		`status=${entry.state.value.status} data=${fmt(entry.state.value.data)} asyncStatus=${entry.asyncStatus.value} ` +
			seeEntry(entry)
	);
}

head('the last user leaves, another stays');
{
	const { inScope, queryCache } = setup();
	const f = fetcher();
	const a = inScope(() => useQuery({ key: ['k'], query: f.fn }));
	const b = inScope(() => useQuery({ key: ['k'], query: f.fn }));
	await flush();
	a.scope.stop();
	say('one of two scopes stopped: signal aborted', String(f.calls[0].signal.aborted));
	void b;
}

head('useQuery with no scope and no component (module level)');
{
	const { noScope, queryCache } = setup();
	const f = fetcher();
	const q = noScope(() => useQuery({ key: ['k'], query: f.fn }));
	await flush();
	const entry = queryCache.get(['k']);
	say('fetches', String(f.calls.length));
	f.calls[0].resolve('v1');
	await flush();
	say('landed', see(q, entry));
	queryCache.invalidateQueries({ key: ['k'] });
	await flush();
	say('invalidateQueries: fetches', String(f.calls.length) + ' | ' + seeEntry(entry));
	await advance(300_000);
	say('after gcTime the entry is in the cache', String(queryCache.get(['k']) === entry));
	say('the reader still shows', see(q));
}

head(
	'useQuery outside any injection context (a bare call at module level, after the app was made)'
);
{
	setup();
	const f = fetcher();
	try {
		const q = useQuery({ key: ['bare'], query: f.fn });
		await flush();
		say('useQuery() returns a result; fetches', String(f.calls.length) + ' | ' + see(q));
	} catch (e) {
		say('throws', fmt(e).slice(0, 200));
	}
}

head('useQuery in a Pinia store');
{
	const { noScope, queryCache, pinia } = setup();
	const f = fetcher();
	const useStore = defineStore('s', () => {
		const q = useQuery({ key: ['k'], query: f.fn });
		return { data: q.data, status: q.status };
	});
	const store = noScope(() => useStore(pinia));
	await flush();
	const entry = queryCache.get(['k']);
	say('entry', seeEntry(entry));
	f.calls[0].resolve('v1');
	await flush();
	queryCache.invalidateQueries({ key: ['k'] });
	await flush();
	say('invalidateQueries with no component mounted: fetches', String(f.calls.length));
	say('store.data', fmt(store.data));
}

head('read where nothing tracks it');
{
	const { inScope, queryCache } = setup();
	const f = fetcher();
	const a = inScope(() => useQuery({ key: ['k'], query: f.fn }));
	const untracked = computed(() => a.ret.data.value); // a computed no effect reads
	say('read in a computed nobody watches', fmt(untracked.value) + ' (no throw)');
	f.calls[0].resolve('v1');
	await flush();
	say('read again', fmt(untracked.value));
	const state = inScope(() => useQueryState(['k']));
	const absent = inScope(() => useQueryState(['absent']));
	await flush();
	say(
		'useQueryState of the key (reads, never fetches)',
		fmt({ status: state.ret.status.value, data: state.ret.data.value })
	);
	say(
		'useQueryState of a key nobody asked',
		fmt({
			status: absent.ret.status.value,
			data: absent.ret.data.value,
			isPending: absent.ret.isPending.value
		})
	);
	say('fetches', String(f.calls.length));
	say('consumers', String(queryCache.get(['k']).deps.size));
}

head('is an inactive entry refetched by anything?');
{
	const { inScope, queryCache } = setup();
	const f = fetcher();
	const a = inScope(() => useQuery({ key: ['k'], query: f.fn }));
	await flush();
	f.calls[0].resolve('v1');
	await flush();
	const entry = queryCache.get(['k']);
	a.scope.stop();
	await advance(60_000);
	say('60 s inactive: fetches', String(f.calls.length));
	queryCache.invalidateQueries({ key: ['k'] });
	await flush();
	say('invalidateQueries(filter): fetches', String(f.calls.length) + ' | ' + seeEntry(entry));
	queryCache.invalidateQueries({ key: ['k'] }, 'all');
	await flush();
	say("invalidateQueries(filter, 'all'): fetches", String(f.calls.length));
	f.calls[1].resolve('v2');
	await flush();
	const b = inScope(() => useQuery({ key: ['k'], query: f.fn }));
	say('a new user in the same tick sees', see(b.ret, entry));
	await flush();
	say('fresh (staleTime 5 s): fetches after the new user', String(f.calls.length));
}

head('gcTime: 0 with nobody left');
{
	const { inScope, queryCache } = setup();
	const f = fetcher();
	const a = inScope(() => useQuery({ key: ['k'], query: f.fn, gcTime: 0 }));
	await flush();
	f.calls[0].resolve('v1');
	await flush();
	a.scope.stop();
	await advance(0);
	say('in the cache after the scope stopped', String(queryCache.get(['k']) !== undefined));
	const b = inScope(() => useQuery({ key: ['k'], query: f.fn, gcTime: 0 }));
	say('a new user sees', see(b.ret));
}
process.exit(0);

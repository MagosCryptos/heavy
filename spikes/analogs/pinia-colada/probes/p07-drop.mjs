// R8. Dropping what an entry holds at once and reading again.
import { fetcher, flush, fmt, head, say, see, seeEntry, setup } from './lib.mjs';
import { ref } from 'vue';
import { useQuery } from '@pinia/colada';

console.log('PROBE p07-drop');

async function activeWithData() {
	const ctx = setup();
	const f = fetcher();
	const user = ctx.inScope(() => useQuery({ key: ['k'], query: f.fn }));
	await flush();
	f.calls[0].resolve('v1');
	await flush();
	return { ...ctx, f, q: user.ret, scope: user.scope, entry: ctx.queryCache.get(['k']) };
}

head('invalidateQueries: marks stale, keeps the data, refetches');
{
	const { f, q, entry, queryCache } = await activeWithData();
	queryCache.invalidateQueries({ key: ['k'] });
	say('same tick', see(q, entry));
	f.calls[1].resolve('v2');
	await flush();
	say('landed', see(q, entry));
}

head('queryCache.remove(entry) on an active entry');
{
	const { f, q, entry, queryCache, inScope } = await activeWithData();
	queryCache.remove(entry);
	say('same tick: the reader', see(q));
	say('  in the cache', String(queryCache.get(['k']) !== undefined));
	await flush();
	say('after a flush: fetches', String(f.calls.length) + ' | reader ' + see(q));
	const second = inScope(() => useQuery({ key: ['k'], query: f.fn }));
	await flush();
	say('a second user of the key gets a new entry', see(second.ret));
	say('  the first reader is on the removed entry', see(q));
	f.calls[1].resolve('v2');
	await flush();
	say('the new entry lands: second', see(second.ret));
	say('  first', see(q));
	queryCache.invalidateQueries({ key: ['k'] });
	await flush();
	f.calls.at(-1).resolve('v3');
	await flush();
	say(
		'after an invalidation: second',
		fmt(second.ret.data.value) + ' | first ' + fmt(q.data.value)
	);
}

head('setQueryData(key, undefined)');
{
	const { f, q, entry, queryCache } = await activeWithData();
	queryCache.setQueryData(['k'], undefined);
	say('same tick', see(q, entry));
	await flush();
	say('fetches after it', String(f.calls.length - 1));
}

head('a reset by hand: cancel + setEntryState(pending) + fetch');
{
	const { f, q, entry, queryCache } = await activeWithData();
	q.refetch(); // a fetch is in flight when the terms are dropped
	await flush();
	queryCache.cancel(entry);
	queryCache.setEntryState(entry, { status: 'pending', data: undefined, error: null });
	say('same tick', see(q, entry));
	entry.when = 0;
	queryCache.fetch(entry).catch(() => {});
	say('fetch(entry)', see(q, entry));
	f.calls[1].resolve('OLD TERMS');
	await flush();
	say('the fetch begun before the drop resolves', see(q, entry));
	f.calls[2].resolve('NEW TERMS');
	await flush();
	say('the new one lands', see(q, entry));
}

head('a key that carries a version: bump it');
{
	const { inScope } = setup();
	const f = fetcher();
	const version = ref(0);
	const { ret: q } = inScope(() => useQuery({ key: () => ['quote', version.value], query: f.fn }));
	await flush();
	f.calls[0].resolve('terms 0');
	await flush();
	version.value++;
	say('same tick', see(q));
	await flush();
	say('after the flush', see(q));
}
void seeEntry;
process.exit(0);

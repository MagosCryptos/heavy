// R11. Our twelve situations, as a useQuery() result shows each (and the entry behind it).
import { advance, fetcher, flush, fmt, head, say, see, setup } from './lib.mjs';
import { ref } from 'vue';
import { useQuery, useQueryState } from '@pinia/colada';
import { PiniaColadaRetry } from '@pinia/colada-plugin-retry';

console.log('PROBE p10-situations');

const row = (label, q, entry) => {
	const e = entry
		? ` | entry.when=${entry.when ? 'set' : 0} stale=${entry.stale} active=${entry.active}`
		: ' | (no entry)';
	const s = `status=${q.status.value} asyncStatus=${q.asyncStatus.value} data=${fmt(q.data.value)} error=${fmt(q.error.value)} isPending=${q.isPending.value} isLoading=${q.isLoading.value} isPlaceholderData=${q.isPlaceholderData?.value}`;
	say(label, s + e);
};

head('the twelve');
{
	const { inScope, queryCache } = setup();

	// 1. nothing asked for
	const f1 = fetcher();
	const s1 = inScope(() => useQuery({ key: ['s1'], query: f1.fn, enabled: false }));
	await flush();
	row(' 1 nothing asked for (enabled: false)', s1.ret, queryCache.get(['s1']));

	// 2. asked for, never read, nobody watches
	const f2 = fetcher();
	const e2 = queryCache.ensure({ key: ['s2'], query: f2.fn });
	const s2 = inScope(() => useQueryState(['s2']));
	await flush();
	say(
		' 2 asked for, never read, nobody watches (ensure(), read by useQueryState)',
		`status=${s2.ret.status.value} asyncStatus=${s2.ret.asyncStatus.value} data=${fmt(s2.ret.data.value)} error=${fmt(s2.ret.error.value)} isPending=${s2.ret.isPending.value} | entry.when=${e2.when} stale=${e2.stale} active=${e2.active} | fetches ${f2.calls.length}`
	);

	// 3. first read running
	const f3 = fetcher();
	const s3 = inScope(() => useQuery({ key: ['s3'], query: f3.fn }));
	await flush();
	row(' 3 first read running', s3.ret, queryCache.get(['s3']));

	// 4. waiting for typing to stop: no such state; the nearest is the tick between a key change and the watcher
	const f4 = fetcher();
	const typed = ref('a');
	const s4 = inScope(() => useQuery({ key: () => ['s4', typed.value], query: f4.fn }));
	await flush();
	typed.value = 'ab';
	row(' 4 (nearest) key changed, watcher not yet run', s4.ret, queryCache.get(['s4', 'ab']));
	await flush();
	row('   one flush later it is situation 3', s4.ret, queryCache.get(['s4', 'ab']));

	// 5. a value, no read running: good / too old / invalidated
	const f5 = fetcher();
	const s5 = inScope(() => useQuery({ key: ['s5'], query: f5.fn, enabled: true }));
	await flush();
	f5.calls[0].resolve('v1');
	await flush();
	const e5 = queryCache.get(['s5']);
	row(' 5a a value, no read running, fresh', s5.ret, e5);
	await advance(6_000);
	row(' 5b the same, older than staleTime', s5.ret, e5);
	queryCache.invalidate(e5);
	row(' 5c the same, invalidated and not refetched (invalidate(entry))', s5.ret, e5);

	// 6. a value, a newer read running
	s5.ret.refetch();
	await flush();
	row(' 6 a value, a newer read running', s5.ret, e5);

	// 7. a value carried over from other arguments, its own read running
	const f7 = fetcher();
	const id = ref(1);
	const s7 = inScope(() =>
		useQuery({ key: () => ['s7', id.value], query: f7.fn, placeholderData: (previous) => previous })
	);
	await flush();
	f7.calls[0].resolve('for 1');
	await flush();
	id.value = 2;
	await flush();
	row(' 7 a value of other arguments, its own read running', s7.ret, queryCache.get(['s7', 2]));

	// 8. failed, nothing to show, no read running
	const f8 = fetcher();
	const s8 = inScope(() => useQuery({ key: ['s8'], query: f8.fn }));
	await flush();
	f8.calls[0].reject(new Error('boom'));
	await flush();
	row(' 8 failed, nothing to show, no read running', s8.ret, queryCache.get(['s8']));

	// 9. failed, nothing to show, retry running
	s8.ret.refetch();
	await flush();
	row(' 9 failed, nothing to show, retry running', s8.ret, queryCache.get(['s8']));

	// 10. failed, older value shown, no read running
	const f10 = fetcher();
	const s10 = inScope(() => useQuery({ key: ['s10'], query: f10.fn }));
	await flush();
	f10.calls[0].resolve('older');
	await flush();
	s10.ret.refetch();
	await flush();
	f10.calls[1].reject(new Error('boom'));
	await flush();
	row('10 failed, older value shown, no read running', s10.ret, queryCache.get(['s10']));

	// 11. failed, older value shown, retry running
	s10.ret.refetch();
	await flush();
	row('11 failed, older value shown, retry running', s10.ret, queryCache.get(['s10']));

	// 12. terms dropped, nothing to show (by hand: there is no call for it)
	const f12 = fetcher();
	const s12 = inScope(() => useQuery({ key: ['s12'], query: f12.fn }));
	await flush();
	f12.calls[0].resolve('terms');
	await flush();
	const e12 = queryCache.get(['s12']);
	queryCache.cancel(e12);
	queryCache.setEntryState(e12, { status: 'pending', data: undefined, error: null });
	row('12 terms dropped, nothing to show (cancel + setEntryState by hand)', s12.ret, e12);
	queryCache.fetch(e12).catch(() => {});
	row('   and reading again', s12.ret, e12);
}

head('states it has that the twelve do not name');
{
	const { inScope, queryCache } = setup({ plugins: [PiniaColadaRetry()] });
	let n = 0;
	const a = inScope(() =>
		useQuery({ key: ['a'], query: async () => (n++, Promise.reject(new Error(`boom ${n}`))) })
	);
	await flush();
	row('retry plugin, waiting between attempts (nothing held)', a.ret, queryCache.get(['a']));
	say(
		'  the plugin adds',
		`isRetrying=${a.ret.isRetrying.value} retryCount=${a.ret.retryCount.value} retryError=${fmt(a.ret.retryError.value)}`
	);
}
{
	const { inScope, queryCache } = setup();
	const f = fetcher();
	const b = inScope(() => useQuery({ key: ['b'], query: f.fn, placeholderData: 'PLACEHOLDER' }));
	await flush();
	row(
		'a placeholder that is not a carried-over value, first read running',
		b.ret,
		queryCache.get(['b'])
	);
	f.calls[0].reject(new Error('boom'));
	await flush();
	row('  the read fails', b.ret, queryCache.get(['b']));

	const g = fetcher();
	const c = inScope(() => useQuery({ key: ['c'], query: g.fn, initialData: () => 'INITIAL' }));
	await flush();
	row('initialData', c.ret, queryCache.get(['c']));
	say('  fetches', String(g.calls.length));

	const h = fetcher();
	const d = inScope(() => useQuery({ key: ['d'], query: h.fn }));
	await flush();
	queryCache.cancel(queryCache.get(['d']));
	row('first read cancelled (cancelQueries / invalidate(entry))', d.ret, queryCache.get(['d']));
	await advance(60_000);
	say('  fetches 60 s later', String(h.calls.length));
}
void see;
process.exit(0);

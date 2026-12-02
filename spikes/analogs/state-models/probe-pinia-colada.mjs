// Pinia Colada 2.0.0 with pinia 4.1.0 and vue 3.5.46, headless: an app that is never mounted
// (for inject and the plugin) and an effect scope as the query's consumer.
import { createApp, effectScope, nextTick, ref } from 'vue';
import { createPinia } from 'pinia';
import { PiniaColada, useQuery, useQueryCache } from '@pinia/colada';
import { line, manualFetcher, settle } from './lib.mjs';

console.log('PROBE pinia-colada');
process.env.NODE_ENV = 'production';

function setup() {
	const app = createApp({ render: () => null });
	const pinia = createPinia();
	app.use(pinia);
	app.use(PiniaColada, {});
	const cache = app.runWithContext(() => useQueryCache(pinia));
	const use = (options) => {
		const scope = effectScope(true);
		const q = app.runWithContext(() => scope.run(() => useQuery(options)));
		return { q, scope };
	};
	return { app, cache, use };
}

const see = (q, cache, key) => {
	const entry = key ? cache.get(key) : undefined;
	return {
		status: q.status.value,
		asyncStatus: q.asyncStatus.value,
		data: q.data.value,
		error: q.error.value,
		isPending: q.isPending.value,
		isLoading: q.isLoading.value,
		isPlaceholderData: q.isPlaceholderData.value,
		...(entry ? { 'entry.stale': entry.stale, 'entry.active': entry.active } : {})
	};
};

// --- The twelve situations -------------------------------------------------------------
console.log(' situations');
{
	const { cache, use } = setup();

	// 1. nothing asked: enabled false
	const f1 = manualFetcher();
	const off = use({ key: ['off'], query: () => f1.fetcher(), enabled: false });
	await settle();
	line('1 nothing asked (enabled: false)', see(off.q, cache, ['off']));
	line('  fetcher calls', String(f1.calls.length));

	// 2. asked for, never read, nobody watches: an entry ensured, no consumer
	const f2 = manualFetcher();
	const entry2 = cache.ensure({
		key: ['cold'],
		query: () => f2.fetcher(),
		staleTime: 5000,
		gcTime: 300000,
		enabled: true
	});
	line('2 entry ensured, no consumer', {
		status: entry2.state.value.status,
		asyncStatus: entry2.asyncStatus.value,
		data: entry2.state.value.data,
		'entry.stale': entry2.stale,
		'entry.active': entry2.active,
		when: entry2.when
	});

	// 3. first read running
	const f = manualFetcher();
	const id = ref(1);
	const a = use({
		key: () => ['item', id.value],
		query: () => f.fetcher(id.value),
		staleTime: 5000
	});
	await settle();
	line('3 first read running', see(a.q, cache, ['item', 1]));

	// 5. a value, no read running
	f.last().resolve('one');
	await settle();
	line('5 value, idle', see(a.q, cache, ['item', 1]));

	// 6. a value, a newer read running
	const p6 = a.q.refetch();
	await nextTick();
	line('6 value, refetch running', see(a.q, cache, ['item', 1]));

	// 11 then 10: failed with an older value
	f.last().reject(new Error('boom'));
	await p6;
	await settle();
	line('10 refetch failed, older value kept', see(a.q, cache, ['item', 1]));
	const p11 = a.q.refetch();
	await nextTick();
	line('11 failed, older value, retry running', see(a.q, cache, ['item', 1]));
	f.last().resolve('one again');
	await p11;
	await settle();
	line('   retry succeeded', see(a.q, cache, ['item', 1]));

	// 7. arguments change, same tick and after
	id.value = 2;
	line('7 args changed, same tick (no placeholderData)', see(a.q, cache, ['item', 2]));
	await settle();
	line('  after a tick', see(a.q, cache, ['item', 2]));
	f.last().resolve('two');
	await settle();

	// 7 with placeholderData
	const g = manualFetcher();
	const gid = ref(1);
	const b = use({
		key: () => ['kept', gid.value],
		query: () => g.fetcher(gid.value),
		placeholderData: (previous) => previous
	});
	await settle();
	g.last().resolve('kept-1');
	await settle();
	gid.value = 2;
	line('7 args changed, same tick (placeholderData: prev)', see(b.q, cache, ['kept', 2]));
	await settle();
	line('  after a tick', see(b.q, cache, ['kept', 2]));
	g.last().reject(new Error('second failed'));
	await settle();
	line('  its read failed: is the carried value still shown?', see(b.q, cache, ['kept', 2]));

	// 8, 9: failed with nothing
	const h = manualFetcher();
	const c = use({ key: ['bad'], query: () => h.fetcher() });
	await settle();
	h.last().reject(new Error('first failed'));
	await settle();
	line('8 failed, nothing to show, idle', see(c.q, cache, ['bad']));
	const p9 = c.q.refetch();
	await nextTick();
	line('9 failed, nothing to show, retry running', see(c.q, cache, ['bad']));
	h.last().reject(new Error('again'));
	await p9;
	line('  calls made by the library on its own after the failure', String(h.calls.length - 2));

	// 12: drop what is held and read again. invalidateQueries keeps the data.
	await cache.invalidateQueries({ key: ['item', 2] }, false);
	line('12? invalidateQueries(…, false): data kept', see(a.q, cache, ['item', 2]));
	const entry = cache.get(['item', 2]);
	cache.setEntryState(entry, { status: 'pending', data: undefined, error: null });
	const p12 = cache.fetch(entry);
	await nextTick();
	line('12 setEntryState(pending) + fetch', see(a.q, cache, ['item', 2]));
	f.last().resolve('two again');
	await p12;

	// last consumer leaves
	a.scope.stop();
	line('  consumer stopped', {
		'entry.active': cache.get(['item', 2]).active,
		gcTimeoutSet: cache.get(['item', 2]).gcTimeout !== undefined,
		gcTime: cache.get(['item', 2]).options.gcTime
	});
	for (const e of cache.getEntries()) clearTimeout(e.gcTimeout);
	off.scope.stop();
	b.scope.stop();
	c.scope.stop();
	for (const e of cache.getEntries()) clearTimeout(e.gcTimeout);
}

// --- R5: a fetch in flight when the invalidation fires ----------------------------------
console.log(' invalidateQueries while a fetch is in flight');
{
	const { cache, use } = setup();
	const f = manualFetcher();
	const a = use({ key: ['balance'], query: ({ signal }) => f.fetcher(signal), staleTime: 60000 });
	await settle();
	f.calls[0].resolve('before-0');
	await settle();
	const p1 = a.q.refetch(); // call 2, begun before the "mutation"
	await nextTick();
	line('refetch begun before the mutation', see(a.q, cache, ['balance']));
	const inv = cache.invalidateQueries({ key: ['balance'] }); // the mutation settled
	await nextTick();
	line('after invalidateQueries', {
		calls: f.calls.length,
		call2aborted: f.calls[1].arg.aborted,
		...see(a.q, cache, ['balance'])
	});
	f.calls[1].resolve('stale: read before the mutation');
	await settle();
	line('call 2 (before the mutation) answered', see(a.q, cache, ['balance']));
	f.calls[2].resolve('fresh: read after the mutation');
	await inv;
	await settle();
	line('call 3 (after the mutation) answered', see(a.q, cache, ['balance']));
	line('what the pre-mutation refetch() promise resolved to', { data: (await p1).data });

	// the other order: the late answer of the older call
	const p3 = a.q.refetch(); // call 4
	await nextTick();
	const inv2 = cache.invalidateQueries({ key: ['balance'] }); // call 5
	await nextTick();
	f.calls[4].resolve('fresh-2');
	await inv2;
	f.calls[3].resolve('stale-2, answered last');
	await settle();
	line('older call answered after the newer one', see(a.q, cache, ['balance']));
	await p3;

	// refresh() joins a read in progress
	const before = f.calls.length;
	const entry = cache.get(['balance']);
	entry.when = 0; // stale
	const r1 = a.q.refresh();
	const r2 = a.q.refresh();
	await nextTick();
	line('two refresh() calls on stale data', { newCalls: f.calls.length - before });
	f.last().resolve('joined');
	await Promise.all([r1, r2]);

	// an inactive entry is invalidated but not fetched
	a.scope.stop();
	const n = f.calls.length;
	await cache.invalidateQueries({ key: ['balance'] });
	line('invalidateQueries with no consumer', {
		newCalls: f.calls.length - n,
		'entry.stale': cache.get(['balance']).stale,
		data: cache.get(['balance']).state.value.data
	});
	const again = use({
		key: ['balance'],
		query: ({ signal }) => f.fetcher(signal),
		staleTime: 60000
	});
	await settle();
	line('a consumer comes back', {
		newCalls: f.calls.length - n,
		...see(again.q, cache, ['balance'])
	});
	f.last().resolve('read on return');
	await settle();
	again.scope.stop();
	for (const e of cache.getEntries()) clearTimeout(e.gcTimeout);
}

// --- R1/R9: sharing and identity ---------------------------------------------------------
console.log(' sharing and identity');
{
	const { cache, use } = setup();
	const f = manualFetcher();
	const a = use({ key: ['same', { b: 2, a: 1 }], query: () => f.fetcher() });
	const b = use({ key: ['same', { a: 1, b: 2 }], query: () => f.fetcher() });
	await settle();
	line('two useQuery, equal keys (object key order differs)', { calls: f.calls.length });
	const first = { list: [1, 2, 3] };
	f.last().resolve(first);
	await settle();
	const held = a.q.data.value;
	const p = a.q.refetch();
	await nextTick();
	f.last().resolve({ list: [1, 2, 3] });
	await p;
	line(
		'refetch brought a deep-equal object: same reference kept?',
		String(a.q.data.value === held)
	);
	a.scope.stop();
	b.scope.stop();
	for (const e of cache.getEntries()) clearTimeout(e.gcTimeout);
}

// R7. A reactive key changes: what the reader sees, placeholderData, the delay plugin.
import { advance, fetcher, flush, fmt, head, say, see, seeEntry, setup, t } from './lib.mjs';
import { ref, watch } from 'vue';
import { useQuery } from '@pinia/colada';
import { PiniaColadaDelay } from '@pinia/colada-plugin-delay';

console.log('PROBE p06-key-change');

head('the key changes, no placeholderData');
{
	const { inScope, queryCache } = setup();
	const f = fetcher();
	const id = ref(1);
	const { ret: q } = inScope(() => useQuery({ key: () => ['user', id.value], query: f.fn }));
	await flush();
	f.calls[0].resolve('user 1');
	await flush();
	say('id = 1 landed', see(q));
	id.value = 2;
	say('id = 2, same tick', see(q));
	say(
		'  fetches started in the same tick',
		String(f.calls.length - 1) + ' (the watcher runs in the next flush)'
	);
	await flush();
	say('after the flush', see(q));
	say(
		'  entries',
		queryCache
			.getEntries()
			.map((e) => `${e.keyHash} active=${e.active}`)
			.join('  ')
	);
	id.value = 1;
	say('back to id = 1, same tick (cached, fresh)', see(q));
	await flush();
	say('  #2 (for id 2) aborted when its only user left', String(f.calls[1].signal.aborted));
	say('  fetches for id 1 after coming back while fresh', String(f.calls.length - 2));
	await advance(6_000);
	id.value = 2;
	await flush();
	f.calls.at(-1).resolve('user 2');
	await flush();
	id.value = 1;
	say('back to id = 1 when stale, same tick', see(q));
	await flush();
	say('  after the flush', see(q));
}

head('rapid key changes: 1 -> 2 -> 3 -> 4 in one tick, then one per flush');
{
	const { inScope } = setup();
	const started = [];
	const id = ref(1);
	inScope(() =>
		useQuery({
			key: () => ['user', id.value],
			query: async ({ signal }) => (started.push(id.value), new Promise(() => void signal))
		})
	);
	await flush();
	id.value = 2;
	id.value = 3;
	id.value = 4;
	await flush();
	say('fetches started for ids', started.join(', '));
	for (const n of [5, 6, 7]) {
		id.value = n;
		await flush();
	}
	say(
		'one change per flush: fetches started for ids',
		started.join(', ') + ' (no debounce: every flushed key fetches)'
	);
}

head('placeholderData: (previous) => previous');
{
	const { inScope, queryCache } = setup();
	const f = fetcher();
	const id = ref(1);
	const seen = [];
	const { ret: q } = inScope(() => {
		const q = useQuery({
			key: () => ['user', id.value],
			query: f.fn,
			placeholderData: (previous) => previous
		});
		watch(
			() => q.data.value,
			(v) => seen.push(fmt(v)),
			{ flush: 'sync' }
		);
		return q;
	});
	say('first load, nothing before', see(q));
	await flush();
	f.calls[0].resolve('user 1');
	await flush();
	id.value = 2;
	say('id = 2, same tick', see(q));
	say(
		'  the entry itself',
		`status=${queryCache.get(['user', 2])?.state.value.status} data=${fmt(queryCache.get(['user', 2])?.state.value.data)}`
	);
	await flush();
	say('after the flush', see(q));
	id.value = 3;
	await flush();
	say('id = 3 while 2 was still loading (placeholder of a placeholder)', see(q));
	f.calls[2].reject(new Error('boom'));
	await flush();
	say('the fetch for id 3 fails', see(q));
	say('values data took', seen.join(' -> '));
}

head('placeholderData as a plain value');
{
	const { inScope } = setup();
	const f = fetcher();
	const { ret: q } = inScope(() =>
		useQuery({ key: ['k'], query: f.fn, placeholderData: 'PLACEHOLDER' })
	);
	say('first load', see(q));
	f.calls[0].resolve('v1');
	await flush();
	say('landed', see(q));
}

head('delay plugin (default 200 ms)');
{
	const { inScope, queryCache } = setup({ plugins: [PiniaColadaDelay()] });
	const f = fetcher();
	const base = t();
	const { ret: q } = inScope(() => useQuery({ key: ['k'], query: f.fn }));
	say(
		`t+${t() - base} same tick: fetch started`,
		`${f.calls.length === 1} | asyncStatus=${q.asyncStatus.value} isLoading=${q.isLoading.value} isDelaying=${q.isDelaying.value} status=${q.status.value}`
	);
	await advance(199);
	say(`t+${t() - base}`, `asyncStatus=${q.asyncStatus.value} isDelaying=${q.isDelaying.value}`);
	await advance(1);
	say(`t+${t() - base}`, `asyncStatus=${q.asyncStatus.value} isDelaying=${q.isDelaying.value}`);
	f.calls[0].resolve('v1');
	await flush();
	say(
		'landed',
		`asyncStatus=${q.asyncStatus.value} isDelaying=${q.isDelaying.value} data=${fmt(q.data.value)}`
	);
	q.refetch();
	await advance(100);
	f.calls[1].resolve('v2');
	await flush();
	say(
		'a refetch that takes 100 ms: asyncStatus never said loading',
		`asyncStatus=${q.asyncStatus.value} data=${fmt(q.data.value)}`
	);
	(void queryCache, seeEntry);
}
process.exit(0);

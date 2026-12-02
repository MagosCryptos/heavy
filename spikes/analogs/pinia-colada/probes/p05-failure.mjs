// R6. A failed fetch, and the retry plugin.
import {
	advance,
	fetcher,
	flush,
	fmt,
	head,
	outcome,
	say,
	see,
	seeEntry,
	setup,
	t
} from './lib.mjs';
import { useQuery } from '@pinia/colada';
import { PiniaColadaRetry } from '@pinia/colada-plugin-retry';

console.log('PROBE p05-failure');

head('no plugin: first fetch fails');
{
	const { inScope, queryCache } = setup();
	const f = fetcher();
	const { ret: q } = inScope(() => useQuery({ key: ['k'], query: f.fn }));
	await flush();
	f.calls[0].reject(new Error('boom 1'));
	await flush();
	const entry = queryCache.get(['k']);
	say('failed', see(q, entry));
	await advance(120_000);
	say('120 s later: calls', String(f.calls.length) + ' (nothing retries)');
	const r = await outcome(q.refresh());
	say('refresh() on an error entry always fetches: calls', String(f.calls.length));
	say('while it runs', see(q, entry));
	f.calls[1].resolve('v1');
	await flush();
	say('it succeeds', see(q, entry));
	say('  refresh()', r());
}

head('no plugin: a refetch fails after a success');
{
	const { inScope, queryCache } = setup();
	const f = fetcher();
	const { ret: q } = inScope(() => useQuery({ key: ['k'], query: f.fn }));
	await flush();
	f.calls[0].resolve('v1');
	await advance(6_000);
	const r = await outcome(q.refetch());
	f.calls[1].reject(new Error('boom 2'));
	await flush();
	const entry = queryCache.get(['k']);
	say('failed', see(q, entry));
	say('  refetch() (throwOnError not set)', r());
	const r2 = await outcome(q.refetch(true));
	f.calls[2].reject(new Error('boom 3'));
	await flush();
	say('  refetch(true)', r2());
	say(
		'  entry.when after the failures is the time of the failure, and stale counts from it',
		seeEntry(entry)
	);
}

head('retry plugin, defaults');
{
	const { inScope, queryCache } = setup({ plugins: [PiniaColadaRetry()] });
	const starts = [];
	const base = t();
	const { ret: q } = inScope(() =>
		useQuery({
			key: ['k'],
			query: async () => (
				starts.push(t() - base),
				Promise.reject(new Error(`boom ${starts.length}`))
			)
		})
	);
	await flush();
	const entry = queryCache.get(['k']);
	const ext = () =>
		fmt({
			isRetrying: q.isRetrying.value,
			retryCount: q.retryCount.value,
			retryError: q.retryError.value
		});
	say('after the first failure', see(q, entry));
	say('  plugin state', ext());
	await advance(999);
	say('t+999 calls', String(starts.length));
	await advance(1);
	say('t+1000 calls', String(starts.length) + ' | ' + ext());
	await advance(2_000);
	say('t+3000 calls', String(starts.length) + ' | ' + ext());
	say('  reader', see(q, entry));
	await advance(300_000);
	say('5 min later: fetch starts (ms)', starts.join(', '));
	say('  reader', see(q, entry));
	say('  plugin state', ext());
}

head('retry plugin: a refetch fails after a success (older value kept)');
{
	const { inScope, queryCache } = setup({ plugins: [PiniaColadaRetry()] });
	let fail = false;
	let n = 0;
	const { ret: q } = inScope(() =>
		useQuery({
			key: ['k'],
			query: async () => (n++, fail ? Promise.reject(new Error(`boom ${n}`)) : `v${n}`)
		})
	);
	await flush();
	const entry = queryCache.get(['k']);
	fail = true;
	await advance(6_000);
	q.refetch();
	await flush();
	say('refetch failed, retry scheduled', see(q, entry));
	say(
		'  plugin state',
		fmt({
			isRetrying: q.isRetrying.value,
			retryCount: q.retryCount.value,
			retryError: q.retryError.value
		})
	);
	await advance(1_000);
	await advance(2_000);
	say('retries used up', see(q, entry));
	say(
		'  plugin state',
		fmt({
			isRetrying: q.isRetrying.value,
			retryCount: q.retryCount.value,
			retryError: q.retryError.value
		})
	);
	say('  calls', String(n));
}

head('retry plugin: retry: 5, delay: 100; the last user leaves during the wait');
{
	const { inScope } = setup({ plugins: [PiniaColadaRetry({ retry: 5, delay: 100 })] });
	let n = 0;
	const user = inScope(() =>
		useQuery({ key: ['k'], query: async () => (n++, Promise.reject(new Error('boom'))) })
	);
	await flush();
	await advance(100);
	say('calls after one retry', String(n));
	user.scope.stop();
	await advance(10_000);
	say('calls 10 s after the scope stopped', String(n));
}

head('retry plugin: invalidateQueries during the wait');
{
	const { inScope, queryCache } = setup({ plugins: [PiniaColadaRetry()] });
	const starts = [];
	const base = t();
	inScope(() =>
		useQuery({
			key: ['k'],
			query: async () => (starts.push(t() - base), Promise.reject(new Error('boom')))
		})
	);
	await flush();
	await advance(500);
	queryCache.invalidateQueries({ key: ['k'] });
	await advance(10_000);
	say('fetch starts (ms)', starts.join(', '));
}

head(
	'retry plugin: retry: 2 on the query (a number), and retry: () => 50 (a function returning a number)'
);
{
	const { inScope } = setup({ plugins: [PiniaColadaRetry()] });
	const a = [];
	const b = [];
	const base = t();
	inScope(() =>
		useQuery({
			key: ['a'],
			retry: 2,
			query: async () => (a.push(t() - base), Promise.reject(new Error('boom')))
		})
	);
	inScope(() =>
		useQuery({
			key: ['b'],
			retry: (count) => (count < 2 ? 50 : false),
			query: async () => (b.push(t() - base), Promise.reject(new Error('boom')))
		})
	);
	const real = console.log;
	console.log = () => {};
	await flush();
	await advance(10_000);
	console.log = real;
	say('retry: 2: fetch starts (ms)', a.join(', '));
	say('retry: (count) => count < 2 ? 50 : false: fetch starts (ms)', b.join(', '));
}
process.exit(0);

// Q12. What a plugin is handed: every query-cache and mutation-cache action, in order.
import { advance, fetcher, flush, head, say, setup } from './lib.mjs';
import { useMutation, useMutationCache, useQuery } from '@pinia/colada';

console.log('PROBE p12-plugin-hooks');

head('actions of the query cache during one life of a query');
{
	const log = [];
	let step = 'setup';
	const mark = (name) => (step = name);
	const recorder = ({ queryCache, pinia }) => {
		queryCache.$onAction(({ name, args, after, onError }) => {
			const i = log.push({ step, name, done: '' }) - 1;
			after(() => (log[i].done = 'after'));
			onError(() => (log[i].done = 'onError'));
			void args;
		});
		useMutationCache(pinia).$onAction(({ name }) =>
			log.push({ step, name: `mutationCache.${name}`, done: '' })
		);
	};
	const { inScope, queryCache } = setup({ plugins: [recorder] });
	const f = fetcher();
	mark('useQuery()');
	const user = inScope(() => useQuery({ key: ['k'], query: f.fn }));
	await flush();
	mark('the fetch resolves');
	f.calls[0].resolve('v1');
	await flush();
	mark('invalidateQueries()');
	queryCache.invalidateQueries({ key: ['k'] });
	await flush();
	mark('the refetch rejects');
	f.calls[1].reject(new Error('boom'));
	await flush();
	mark('setQueryData()');
	queryCache.setQueryData(['k'], 'set');
	mark('getQueryData() / get()');
	queryCache.getQueryData(['k']);
	queryCache.get(['k']);
	mark('a mutation');
	const m = inScope(() => useMutation({ mutation: async () => 1 }));
	await m.ret.mutateAsync();
	mark('scope.stop()');
	user.scope.stop();
	mark('gcTime passes');
	await advance(300_000);
	let last = '';
	for (const { step, name, done } of log) {
		if (step !== last) say(`${step}:`);
		last = step;
		say(`    ${name}${done ? ` (${done})` : ''}`);
	}
	say(
		'distinct query-cache actions seen',
		[...new Set(log.map((l) => l.name).filter((n) => !n.startsWith('mutationCache')))]
			.sort()
			.join(', ')
	);
	say(
		'distinct mutation-cache actions seen',
		[...new Set(log.map((l) => l.name).filter((n) => n.startsWith('mutationCache')))]
			.sort()
			.join(', ')
	);
}

head('a subscriber can replace an argument before the action runs (Pinia hands it the args array)');
{
	const prefix = ({ queryCache }) => {
		queryCache.$onAction(({ name, args }) => {
			if (name === 'ensure') {
				const options = args[0];
				const key = typeof options.key === 'function' ? options.key() : options.key;
				if (key[0] !== 'chain:1') args[0] = { ...options, key: ['chain:1', ...key] };
			}
		});
	};
	const { inScope, queryCache } = setup({ plugins: [prefix] });
	const f = fetcher();
	inScope(() => useQuery({ key: ['balance', '0xabc'], query: f.fn }));
	await flush();
	say('the app wrote the key', '["balance","0xabc"]');
	say(
		'the entry in the cache',
		queryCache
			.getEntries()
			.map((e) => e.keyHash)
			.join(' ')
	);
	say(
		'getEntries({key: ["balance"]}) finds it',
		String(queryCache.getEntries({ key: ['balance'] }).length === 1)
	);
	say(
		'getEntries({key: ["chain:1"]}) finds it',
		String(queryCache.getEntries({ key: ['chain:1'] }).length === 1)
	);
}

head('extending an entry: what `ext` set in the extend action becomes on the useQuery() result');
{
	const { ref } = await import('vue');
	const stamp = ({ queryCache, scope }) => {
		queryCache.$onAction(({ name, args, after }) => {
			if (name === 'extend') scope.run(() => (args[0].ext.blockNumber = ref(null)));
			if (name === 'setEntryState') after(() => (args[0].ext.blockNumber.value = 123));
		});
	};
	const { inScope } = setup({ plugins: [stamp] });
	const f = fetcher();
	const { ret: q } = inScope(() => useQuery({ key: ['k'], query: f.fn }));
	await flush();
	say('q.blockNumber before the data', String(q.blockNumber.value));
	f.calls[0].resolve('v1');
	await flush();
	say('q.blockNumber after setEntryState', String(q.blockNumber.value));
}

head('one call that has every active entry read again');
{
	const { inScope, queryCache } = setup();
	const counts = { a: 0, b: 0, c: 0, off: 0 };
	const make = (name, extra = {}) => ({
		key: [name],
		query: async () => ++counts[name],
		staleTime: 60_000,
		...extra
	});
	inScope(() => useQuery(make('a')));
	inScope(() => useQuery(make('b')));
	const gone = inScope(() => useQuery(make('c')));
	inScope(() => useQuery(make('off', { enabled: false })));
	await flush();
	gone.scope.stop();
	const before = { ...counts };
	await queryCache.invalidateQueries();
	say(
		'invalidateQueries() with no filter: fetches added',
		Object.keys(counts)
			.map((k) => `${k}+${counts[k] - before[k]}`)
			.join(' ') + ' (a, b active; c inactive; off disabled)'
	);
	const mid = { ...counts };
	await Promise.all(queryCache.getEntries({ active: true }).map((e) => queryCache.refresh(e)));
	say(
		'refresh(entry) over getEntries({active: true}) while fresh: fetches added',
		Object.keys(counts)
			.map((k) => `${k}+${counts[k] - mid[k]}`)
			.join(' ')
	);
	const mid2 = { ...counts };
	await Promise.all(queryCache.getEntries({ active: true }).map((e) => queryCache.fetch(e)));
	say(
		'fetch(entry) over getEntries({active: true}): fetches added',
		Object.keys(counts)
			.map((k) => `${k}+${counts[k] - mid2[k]}`)
			.join(' ') + ' (a disabled entry is fetched too: fetch() does not look at enabled)'
	);
}
process.exit(0);

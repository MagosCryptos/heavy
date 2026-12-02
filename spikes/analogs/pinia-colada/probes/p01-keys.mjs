// R1. How a query is identified, shared and matched.
import { fetcher, flush, fmt, head, say, see, setup } from './lib.mjs';
import { ref } from 'vue';
import { defineQuery, defineQueryOptions, toCacheKey, useQuery } from '@pinia/colada';

console.log('PROBE p01-keys');

head('serialisation (toCacheKey)');
say("['a', 1]", toCacheKey(['a', 1]));
say("['a', {y: 2, x: 1}]", toCacheKey(['a', { y: 2, x: 1 }]));
say(
	"['a', {x: 1, y: 2}] same hash",
	String(toCacheKey(['a', { x: 1, y: 2 }]) === toCacheKey(['a', { y: 2, x: 1 }]))
);
say("['a', {x: undefined}]", toCacheKey(['a', { x: undefined }]));
say("['a', undefined]", toCacheKey(['a', undefined]));
say(
	"['a', null] same hash as ['a', undefined]",
	String(toCacheKey(['a', null]) === toCacheKey(['a', undefined]))
);
say("['a', '1'] vs ['a', 1]", `${toCacheKey(['a', '1'])} vs ${toCacheKey(['a', 1])}`);
try {
	say("['a', 1n]", toCacheKey(['a', 1n]));
} catch (e) {
	say("['a', 1n] throws", fmt(e));
}
say("['a', new Date(0)]", toCacheKey(['a', new Date(0)]));
say("['a', new Map([[1, 2]])]", toCacheKey(['a', new Map([[1, 2]])]));

head('two useQuery calls with one key share one entry and one fetch');
{
	const { inScope, queryCache } = setup();
	const f1 = fetcher();
	const f2 = fetcher();
	const a = inScope(() => useQuery({ key: ['user', 1], query: f1.fn }));
	const b = inScope(() => useQuery({ key: ['user', 1], query: f2.fn }));
	await flush();
	say('calls of the first query function', String(f1.calls.length));
	say('calls of the second query function (same key, another function)', String(f2.calls.length));
	say('entries in the cache', String(queryCache.getEntries().length));
	say('consumers of the entry (deps)', String(queryCache.get(['user', 1]).deps.size));
	f1.calls[0].resolve('from f1');
	await flush();
	say('a sees', see(a.ret));
	say('b sees', see(b.ret));
	say(
		'entry.options.query is the second function (the last ensure wins)',
		String(queryCache.get(['user', 1]).options.query === f2.fn)
	);
	a.ret.refetch();
	await flush();
	say(
		'a.refetch() called: first function',
		`${f1.calls.length} call(s), second function ${f2.calls.length} call(s)`
	);
	queryCache.invalidateQueries({ key: ['user', 1] });
	await flush();
	say(
		'invalidateQueries called: first function',
		`${f1.calls.length} call(s), second function ${f2.calls.length} call(s)`
	);
}

head('hierarchical matching (getEntries / invalidateQueries filters)');
{
	const { inScope, queryCache } = setup();
	const keys = [
		['todos'],
		['todos', 1],
		['todos', { status: 'open', page: 2 }],
		['todos', 1, 'comments'],
		['users', 1]
	];
	for (const key of keys) inScope(() => useQuery({ key, query: async () => 1 }));
	await flush();
	const hit = (filter) =>
		queryCache
			.getEntries(filter)
			.map((e) => e.keyHash)
			.join('  ');
	say("{key: ['todos']}", hit({ key: ['todos'] }));
	say("{key: ['todos'], exact: true}", hit({ key: ['todos'], exact: true }));
	say("{key: ['todos', 1]}", hit({ key: ['todos', 1] }));
	say(
		"{key: ['todos', {status: 'open'}]} (partial object)",
		hit({ key: ['todos', { status: 'open' }] })
	);
	say("{key: ['todos', {page: 3}]}", hit({ key: ['todos', { page: 3 }] }) || '(none)');
	say('{} (no key)', String(queryCache.getEntries().length) + ' entries');
	say('{predicate: e => e.key[1] === 1}', hit({ predicate: (e) => e.key[1] === 1 }));
}

head('an empty key');
{
	const { inScope } = setup();
	try {
		inScope(() => useQuery({ key: [], query: async () => 1 }));
		say('accepted');
	} catch (e) {
		say('throws', fmt(e).slice(0, 160));
	}
}

head('defineQueryOptions: a function of the arguments that returns key and query');
{
	const { inScope, queryCache } = setup();
	const f = fetcher();
	const userQuery = defineQueryOptions((id) => ({ key: ['user', id], query: () => f.fn() }));
	say(
		'defineQueryOptions(fn) === fn (identity, types only)',
		String(typeof userQuery === 'function')
	);
	const id = ref(1);
	inScope(() => useQuery(() => userQuery(id.value)));
	inScope(() => useQuery(() => userQuery(1)));
	await flush();
	say('fetches for two users of userQuery(1)', String(f.calls.length));
	say(
		'the key is still written by the app, in the options function',
		queryCache
			.getEntries()
			.map((e) => e.keyHash)
			.join(' ')
	);
	id.value = 2;
	await flush();
	say(
		'after id = 2',
		queryCache
			.getEntries()
			.map((e) => `${e.keyHash} active=${e.active}`)
			.join('  ')
	);
}

head('defineQuery: the setup runs once, every caller gets the same refs');
{
	const { inScope, queryCache } = setup();
	const f = fetcher();
	let setups = 0;
	const useTodos = defineQuery(() => {
		setups++;
		const filter = ref('all');
		const q = useQuery({ key: () => ['todos', filter.value], query: f.fn });
		return { ...q, filter };
	});
	const a = inScope(useTodos);
	const b = inScope(useTodos);
	await flush();
	say('setup ran', `${setups} time(s)`);
	say('a.data === b.data (same refs)', String(a.ret.data === b.ret.data));
	say('fetches', String(f.calls.length));
	say('consumers of the entry', String(queryCache.get(['todos', 'all']).deps.size));
}

head('is there a dimension every key carries?');
{
	// nothing in the options; shown here: a second Pinia is a second, separate cache
	const one = setup();
	const two = setup();
	const f = fetcher();
	one.inScope(() => useQuery({ key: ['block'], query: f.fn }));
	two.inScope(() => useQuery({ key: ['block'], query: f.fn }));
	await flush();
	say('same key in two Pinias: fetches', String(f.calls.length));
}
process.exit(0);

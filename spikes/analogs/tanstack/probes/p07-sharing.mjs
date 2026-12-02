// Q7 (R9): structuralSharing / replaceEqualDeep: is identity kept for nested objects that hold
// bigints? For Maps, Sets, class instances, Dates? And what a bigint does in a query key.
import {
	QueryClient,
	QueryObserver,
	replaceEqualDeep,
	hashKey,
	fakeFetcher,
	head,
	section,
	say,
	settle,
	advance,
	silenced,
	done
} from './lib.mjs';

head('p07-sharing');

section('A. replaceEqualDeep(previous, next) called directly: is `previous` handed back?');
class Trove {
	constructor(debt) {
		this.debt = debt;
	}
}
const pairs = {
	'flat object of bigints, equal': [
		{ debt: 10n ** 18n, coll: 5n },
		{ debt: 10n ** 18n, coll: 5n }
	],
	'nested objects and arrays of bigints, equal': [
		{ trove: { debt: 1n, rates: [1n, 2n, 3n] }, list: [{ id: 7n }] },
		{ trove: { debt: 1n, rates: [1n, 2n, 3n] }, list: [{ id: 7n }] }
	],
	'bigint beyond 2^64, equal': [{ v: 2n ** 200n }, { v: 2n ** 200n }],
	'Map with equal entries': [new Map([['a', 1n]]), new Map([['a', 1n]])],
	'Set with equal members': [new Set([1n]), new Set([1n])],
	'Date with equal time': [new Date(5), new Date(5)],
	'class instance with equal fields': [new Trove(1n), new Trove(1n)],
	'plain object holding an equal Date': [
		{ at: new Date(5), n: 1n },
		{ at: new Date(5), n: 1n }
	],
	'plain object holding an equal Map': [
		{ m: new Map([['a', 1n]]), n: 1n },
		{ m: new Map([['a', 1n]]), n: 1n }
	],
	'object with an undefined field vs the field missing': [{ a: 1n, b: undefined }, { a: 1n }],
	'Uint8Array with equal bytes': [new Uint8Array([1, 2]), new Uint8Array([1, 2])]
};
for (const [name, [a, b]] of Object.entries(pairs)) {
	let outcome;
	try {
		outcome =
			replaceEqualDeep(a, b) === a
				? 'previous kept (identity held)'
				: 'next returned (new identity)';
	} catch (error) {
		outcome = `throws ${error.message}`;
	}
	say(`${name.padEnd(52)} -> ${outcome}`);
}

section('B. partial sharing: one branch changed');
{
	const previous = { trove: { debt: 1n, coll: 2n }, price: { eth: 3000n } };
	const next = { trove: { debt: 1n, coll: 2n }, price: { eth: 3001n } };
	const shared = replaceEqualDeep(previous, next);
	say(
		`root kept=${shared === previous} | unchanged branch kept=${shared.trove === previous.trove} | changed branch kept=${shared.price === previous.price}`
	);
}

section('C. through a query: a refetch that brings an equal value');
{
	const client = new QueryClient();
	client.mount();
	const fn = fakeFetcher();
	const observer = new QueryObserver(client, { queryKey: ['c'], queryFn: fn });
	let notified = 0;
	const unsubscribe = observer.subscribe(() => notified++);
	fn.calls[0].resolve({ debt: 10n ** 18n, branches: [{ id: 0n }, { id: 1n }] });
	await settle();
	const first = observer.getCurrentResult();
	const notifiedBefore = notified;
	await advance(1_000);
	void observer.refetch();
	await settle();
	fn.calls[1].resolve({ debt: 10n ** 18n, branches: [{ id: 0n }, { id: 1n }] });
	await settle();
	const second = observer.getCurrentResult();
	say(
		`data identity kept=${second.data === first.data} | dataUpdatedAt moved=${second.dataUpdatedAt !== first.dataUpdatedAt} | listener calls for the refetch=${notified - notifiedBefore}`
	);
	say(`query-core complaints on console.error: ${silenced.length}`);
	unsubscribe();
}

section('D. structuralSharing: false, and a custom function');
{
	const client = new QueryClient();
	client.mount();
	const fn = fakeFetcher();
	const observer = new QueryObserver(client, {
		queryKey: ['d'],
		queryFn: fn,
		structuralSharing: false
	});
	const unsubscribe = observer.subscribe(() => {});
	fn.calls[0].resolve({ debt: 1n });
	await settle();
	const first = observer.getCurrentResult().data;
	void observer.refetch();
	await settle();
	fn.calls[1].resolve({ debt: 1n });
	await settle();
	say(`structuralSharing false: data identity kept=${observer.getCurrentResult().data === first}`);
	unsubscribe();

	const mapEqual = (a, b) =>
		a instanceof Map &&
		b instanceof Map &&
		a.size === b.size &&
		[...a].every(([k, v]) => b.get(k) === v);
	const fn2 = fakeFetcher();
	const o2 = new QueryObserver(client, {
		queryKey: ['d2'],
		queryFn: fn2,
		structuralSharing: (previous, next) => (mapEqual(previous, next) ? previous : next)
	});
	const u2 = o2.subscribe(() => {});
	fn2.calls[0].resolve(new Map([['a', 1n]]));
	await settle();
	const firstMap = o2.getCurrentResult().data;
	void o2.refetch();
	await settle();
	fn2.calls[1].resolve(new Map([['a', 1n]]));
	await settle();
	say(
		`structuralSharing: (previous, next) => ... with a Map comparison: data identity kept=${o2.getCurrentResult().data === firstMap}`
	);
	u2();
}

section('E. a bigint in a query key (R1)');
{
	try {
		say(`hashKey(['trove', 7n]) = ${hashKey(['trove', 7n])}`);
	} catch (error) {
		say(`hashKey(['trove', 7n]) throws: ${error.message}`);
	}
	const client = new QueryClient();
	try {
		new QueryObserver(client, { queryKey: ['trove', { id: 7n }], queryFn: () => 1 });
		say('new QueryObserver with a bigint in the key: constructed');
	} catch (error) {
		say(`new QueryObserver with a bigint in the key throws: ${error.message}`);
	}
	const withHash = new QueryObserver(client, {
		queryKey: ['trove', { id: 7n }],
		queryFn: () => 1,
		queryKeyHashFn: (key) => JSON.stringify(key, (_, v) => (typeof v === 'bigint' ? `${v}n` : v))
	});
	say(
		`with a queryKeyHashFn that writes bigints as text: queryHash=${withHash.getCurrentQuery().queryHash}`
	);
	say(`hashKey sorts object keys: ${hashKey([{ b: 1, a: 2 }]) === hashKey([{ a: 2, b: 1 }])}`);
	const f1 = () => 1;
	const f2 = () => 2;
	say(
		`a function in a key hashes to null: hashKey(['k', f1]) = ${hashKey(['k', f1])}; two different functions give one hash: ${hashKey(['k', f1]) === hashKey(['k', f2])}`
	);
}

done();

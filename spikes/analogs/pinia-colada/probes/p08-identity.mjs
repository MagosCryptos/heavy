// R9. Does a refetch that brings an equal value keep the object held?
import { fetcher, flush, fmt, head, say, setup } from './lib.mjs';
import { watch } from 'vue';
import { serializeQueryCache, useQuery } from '@pinia/colada';

console.log('PROBE p08-identity');

head('a refetch with a deep-equal value');
{
	const { inScope, queryCache } = setup();
	const make = () => ({ debt: 10n ** 21n, coll: { amount: 5n, branch: 'ETH' }, list: [1, 2, 3] });
	let dataRuns = 0;
	let nestedRuns = 0;
	const { ret: q } = inScope(() => {
		const q = useQuery({ key: ['trove'], query: async () => make() });
		watch(q.data, () => dataRuns++);
		watch(
			() => q.data.value?.coll,
			() => nestedRuns++
		);
		return q;
	});
	await flush();
	const first = q.data.value;
	say('data holds bigints', fmt(first));
	await q.refetch();
	await flush();
	const second = q.data.value;
	say('same object after an equal refetch', String(first === second));
	say('same nested object', String(first.coll === second.coll));
	say('watch(data) ran', `${dataRuns} times (once per fetch)`);
	say('watch(() => data.coll) ran', `${nestedRuns} times`);
	say(
		'state object replaced as well',
		String(queryCache.get(['trove']).state.value.data === second)
	);
	try {
		JSON.stringify(serializeQueryCache(queryCache));
		say('JSON.stringify(serializeQueryCache()) with bigints', 'ok');
	} catch (e) {
		say('JSON.stringify(serializeQueryCache()) with bigints throws', fmt(e));
	}
}

head('setQueryData with the same reference');
{
	const { inScope, queryCache } = setup();
	const value = { a: 1 };
	let runs = 0;
	const { ret: q } = inScope(() => {
		const q = useQuery({ key: ['k'], query: async () => value });
		watch(q.data, () => runs++);
		return q;
	});
	await flush();
	const stateBefore = q.state.value;
	runs = 0;
	queryCache.setQueryData(['k'], value);
	await flush();
	say('data is the same reference', String(q.data.value === value));
	say('the state object is a new one', String(q.state.value !== stateBefore));
	say(
		'watch(data) ran after it',
		`${runs} time(s) (Vue skips a computed whose value is identical)`
	);
}
void fetcher;
process.exit(0);

// @nanostores/query 0.3.4 with nanostores 1.5.5: a fetcher store's value under each situation,
// and invalidateKeys / revalidateKeys / mutateCache with and without a fetch in flight.
import { atom } from 'nanostores';
import { nanoquery } from '@nanostores/query';
import { line, manualFetcher, settle } from './lib.mjs';

console.log('PROBE nanostores-query');

const see = (store) => {
	const v = store.get();
	return {
		data: v.data,
		error: v.error,
		loading: v.loading,
		promise: v.promise ? 'set' : undefined
	};
};

console.log(' situations');
{
	const f = manualFetcher();
	const [createFetcherStore, , { invalidateKeys, revalidateKeys, mutateCache }] = nanoquery({
		fetcher: (...keys) => f.fetcher(keys.join('')),
		dedupeTime: 0,
		onErrorRetry: null
	});
	const $id = atom(null);
	const $item = createFetcherStore(['item/', $id]);
	line('2 store made, no listener', see($item));
	const unsub = $item.listen(() => {});
	await settle();
	line('1 nothing asked (a key part is null)', { ...see($item), calls: f.calls.length });
	$id.set(1);
	await settle();
	line('3 first read running', see($item));
	f.last().resolve('one');
	await settle();
	line('5 value, idle', see($item));
	revalidateKeys('item/1');
	await settle();
	line('6 revalidateKeys: value, read running', see($item));
	f.last().reject(new Error('boom'));
	await settle();
	line('10 failed, older value', see($item));
	revalidateKeys('item/1');
	await settle();
	line('11 revalidateKeys after a failure', see($item));
	f.last().resolve('one again');
	await settle();
	line('   answered', see($item));
	$id.set(2);
	line('7 key changed, same tick', see($item));
	await settle();
	line('  after a tick', see($item));
	f.last().reject(new Error('two failed'));
	await settle();
	line('8 failed, nothing to show', see($item));
	revalidateKeys('item/2');
	await settle();
	line('9 failed, nothing, retry running', see($item));
	f.last().resolve('two');
	await settle();
	invalidateKeys('item/2');
	await settle();
	line('12 invalidateKeys: dropped and read again', see($item));
	f.last().resolve('two again');
	await settle();
	mutateCache('item/2', 'written by hand');
	line('mutateCache(key, data)', { ...see($item), calls: f.calls.length });
	unsub();
}

console.log(' invalidateKeys / revalidateKeys while a fetch is in flight');
for (const how of ['invalidateKeys', 'revalidateKeys']) {
	const f = manualFetcher();
	const [createFetcherStore, , api] = nanoquery({
		fetcher: (...keys) => f.fetcher(keys.join('')),
		dedupeTime: 0,
		onErrorRetry: null
	});
	const $bal = createFetcherStore(['balance']);
	const unsub = $bal.listen(() => {});
	await settle();
	f.calls[0].resolve('v0');
	await settle();
	api.revalidateKeys('balance'); // call 2: begun before the mutation
	await settle();
	api[how]('balance'); // the mutation settled
	await settle();
	line(`${how} with call 2 in flight`, { calls: f.calls.length, ...see($bal) });
	f.calls[1].resolve('STALE: read before the mutation');
	await settle();
	line('call 2 answered', { calls: f.calls.length, ...see($bal) });
	unsub();
}

console.log(' the default retry after a failure');
{
	const f = manualFetcher();
	const delays = [];
	const [createFetcherStore] = nanoquery({
		fetcher: (...keys) => f.fetcher(keys.join('')),
		dedupeTime: 0,
		onErrorRetry: ({ retryCount }) => {
			delays.push(retryCount);
			return 5; // the default is defaultOnErrorRetry: ~~((random + 0.5) * (1 << min(retryCount, 8))) * 2000 ms
		}
	});
	const $bal = createFetcherStore(['balance']);
	const unsub = $bal.listen(() => {});
	await settle();
	f.calls[0].resolve('v0');
	await settle();
	$bal.revalidate();
	await settle();
	f.calls[1].reject(new Error('boom'));
	await settle();
	line('refresh failed', see($bal));
	await settle(10);
	line('the retry timer fired (it calls invalidateKeys)', { calls: f.calls.length, ...see($bal) });
	f.last().resolve('recovered');
	await settle();
	unsub();
}

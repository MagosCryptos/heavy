// Q5 (R7): the key of an observer changes. What data is in the same tick, placeholderData /
// keepPreviousData, isPlaceholderData; and whether anything waits for typing to stop.
import {
	QueryClient,
	QueryObserver,
	keepPreviousData,
	fakeFetcher,
	head,
	section,
	say,
	settle,
	advance,
	brief,
	queryOf,
	done
} from './lib.mjs';

head('p05-keychange');

async function mounted(extra = {}) {
	const client = new QueryClient();
	client.mount();
	const fn = fakeFetcher({ readsSignal: true });
	const options = (amount) => ({
		queryKey: ['quote', amount],
		queryFn: fn,
		staleTime: 60_000,
		...extra
	});
	const observer = new QueryObserver(client, options('1'));
	const seen = [];
	const unsubscribe = observer.subscribe((r) =>
		seen.push(`${r.status}/${r.fetchStatus}/${r.data}`)
	);
	fn.calls[0].resolve('quote-for-1');
	await settle();
	return { client, fn, observer, options, unsubscribe, seen };
}

section('A. key change, no placeholderData');
{
	const { client, fn, observer, options, unsubscribe } = await mounted();
	observer.setOptions(options('2'));
	say(
		`same tick after setOptions(key 2): ${brief(observer.getCurrentResult())} | calls=${fn.calls.length}`
	);
	fn.calls[1].resolve('quote-for-2');
	await settle();
	say(`key 2 lands:                      ${brief(observer.getCurrentResult())}`);
	observer.setOptions(options('1'));
	say(
		`back to key 1 (cached, fresh):    ${brief(observer.getCurrentResult())} | calls=${fn.calls.length}`
	);
	say(
		`  both keys in the cache: ${!!queryOf(client, ['quote', '1'])} ${!!queryOf(client, ['quote', '2'])}`
	);
	unsubscribe();
}

section('B. key change with placeholderData: keepPreviousData');
{
	const { fn, observer, options, unsubscribe } = await mounted({
		placeholderData: keepPreviousData
	});
	observer.setOptions(options('2'));
	const r = observer.getCurrentResult();
	say(`same tick after setOptions(key 2): ${brief(r)}`);
	say(
		`  isFetching=${r.isFetching} isLoading=${r.isLoading} isRefetching=${r.isRefetching} isPending=${r.isPending} dataUpdatedAt=${r.dataUpdatedAt}`
	);
	observer.setOptions(options('3'));
	say(
		`key 3 before key 2 landed:        ${brief(observer.getCurrentResult())} | call 2 aborted=${fn.calls[1].aborted}`
	);
	fn.calls[2].reject(new Error('boom'));
	await settle();
	say(`key 3, attempt 1 failed:          ${brief(observer.getCurrentResult())}`);
	for (const wait of [1_000, 2_000, 4_000]) {
		await advance(wait);
		fn.last().reject(new Error('boom'));
		await settle();
	}
	say(`key 3 fails (retries used up):    ${brief(observer.getCurrentResult())}`);
	unsubscribe();
}

section('C. the fetch for the key that was left');
{
	const { fn, observer, options, unsubscribe, client } = await mounted();
	observer.setOptions(options('2'));
	await settle();
	observer.setOptions(options('3'));
	await settle();
	say(
		`key 2 left while fetching (signal read): call 2 aborted=${fn.calls[1].aborted}; query 2 state=${queryOf(client, ['quote', '2']).state.fetchStatus}`
	);
	unsubscribe();

	const ignoring = fakeFetcher({ readsSignal: false });
	const o2 = new QueryObserver(client, { queryKey: ['other', 'a'], queryFn: ignoring });
	const u2 = o2.subscribe(() => {});
	o2.setOptions({ queryKey: ['other', 'b'], queryFn: ignoring });
	await settle();
	ignoring.calls[0].resolve('late-a');
	await settle();
	say(
		`key a left while fetching (signal not read): its result is still cached: ${client.getQueryData(['other', 'a'])}; the observer shows ${o2.getCurrentResult().data}`
	);
	u2();
}

section('D. typing: five keys 100 ms apart');
{
	const { fn, observer, options, unsubscribe } = await mounted();
	for (const amount of ['12', '123', '1234', '12345', '123456']) {
		observer.setOptions(options(amount));
		await advance(100);
	}
	say(
		`fetches started for the five keys: ${fn.calls.length - 1} (one per key: nothing waits for typing to stop)`
	);
	unsubscribe();
}

done();

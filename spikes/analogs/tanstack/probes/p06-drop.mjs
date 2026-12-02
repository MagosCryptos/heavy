// Q6 (R8): dropping what a query holds at once and reading again: resetQueries, removeQueries,
// setQueryData(undefined). What an observer sees in between.
import {
	QueryClient,
	QueryObserver,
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

head('p06-drop');

const KEY = ['quote'];
async function mounted(extra = {}) {
	const client = new QueryClient();
	client.mount();
	const fn = fakeFetcher({ readsSignal: true });
	const observer = new QueryObserver(client, {
		queryKey: KEY,
		queryFn: fn,
		staleTime: 60_000,
		...extra
	});
	const seen = [];
	const unsubscribe = observer.subscribe((r) =>
		seen.push(`${r.status}/${r.fetchStatus}/${r.data}`)
	);
	fn.calls[0]?.resolve('terms-1');
	await settle();
	seen.length = 0;
	return { client, fn, observer, unsubscribe, seen };
}

section('A. resetQueries on an observed query');
{
	const { client, fn, observer, unsubscribe, seen } = await mounted();
	void client.resetQueries({ queryKey: KEY });
	say(`same tick: ${brief(observer.getCurrentResult())} | calls=${fn.calls.length}`);
	await settle();
	fn.calls[1].resolve('terms-2');
	await settle();
	say(`new read lands: ${brief(observer.getCurrentResult())}`);
	say(`what the listener was told, in order: ${seen.join(' -> ')}`);
	unsubscribe();
}
{
	const { client, fn, observer, unsubscribe } = await mounted();
	void observer.refetch(); // call 2 in flight when the terms are dropped
	await settle();
	void client.resetQueries({ queryKey: KEY });
	await settle();
	say(`with a fetch in flight: call 2 aborted=${fn.calls[1].aborted}, calls=${fn.calls.length}`);
	fn.calls[1].resolve('OLD-terms');
	await settle();
	say(`  call 2 resolves late: ${brief(observer.getCurrentResult())}`);
	unsubscribe();
}
{
	const { client, fn, observer, unsubscribe } = await mounted({ initialData: 'initial' });
	say(
		`with initialData (the query started with it, so no first fetch ran: calls=${fn.calls.length})`
	);
	client.setQueryData(KEY, 'terms-1');
	void client.resetQueries({ queryKey: KEY });
	say(
		`  same tick after resetQueries: ${brief(observer.getCurrentResult())} (back to initialData, not to nothing)`
	);
	unsubscribe();
}

section('B. resetQueries on an unobserved query');
{
	const { client, fn, unsubscribe } = await mounted();
	unsubscribe();
	void client.resetQueries({ queryKey: KEY });
	await settle();
	const s = queryOf(client, KEY).state;
	say(
		`data=${s.data} status=${s.status} fetchStatus=${s.fetchStatus} calls=${fn.calls.length} (emptied, read when next observed)`
	);
}

section('C. removeQueries on an observed query');
{
	const { client, fn, observer, unsubscribe, seen } = await mounted({ refetchInterval: 12_000 });
	client.removeQueries({ queryKey: KEY });
	await settle();
	say(
		`same tick: in cache=${!!queryOf(client, KEY)} | observer still shows ${brief(observer.getCurrentResult())}`
	);
	say(`  listener told: ${seen.length ? seen.join(' -> ') : 'nothing'}; calls=${fn.calls.length}`);
	await advance(12_000);
	say(
		`  at the observer's next interval tick: calls=${fn.calls.length} ${brief(observer.getCurrentResult())}`
	);
	unsubscribe();
}

section('D. setQueryData(key, undefined)');
{
	const { client, observer, unsubscribe } = await mounted();
	const returned = client.setQueryData(KEY, undefined);
	say(`returned ${returned}; observer shows ${brief(observer.getCurrentResult())} (a no-op)`);
	unsubscribe();
}

section('E. a drop that is not a transaction: predicate over many queries');
{
	const client = new QueryClient();
	client.mount();
	const fn = fakeFetcher();
	const a = new QueryObserver(client, {
		queryKey: ['quote', 'a'],
		queryFn: fn,
		meta: { tags: ['quotes'] }
	});
	const b = new QueryObserver(client, {
		queryKey: ['balance'],
		queryFn: fn,
		meta: { tags: ['loans'] }
	});
	const ua = a.subscribe(() => {});
	const ub = b.subscribe(() => {});
	fn.calls[0].resolve('qa');
	fn.calls[1].resolve('bal');
	await settle();
	void client.resetQueries({ predicate: (q) => q.meta?.tags?.includes('quotes') });
	say(
		`resetQueries({ predicate: meta.tags has 'quotes' }): quote=${a.getCurrentResult().data} balance=${b.getCurrentResult().data} calls=${fn.calls.length}`
	);
	ua();
	ub();
}

done();

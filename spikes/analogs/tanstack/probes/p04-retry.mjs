// Q4 (R6): retry defaults, what data and error hold while retrying and after a failed background
// refetch, and whether anything retries once the retries are used up.
import {
	QueryClient,
	QueryObserver,
	head,
	section,
	say,
	settle,
	advance,
	brief,
	done
} from './lib.mjs';

head('p04-retry');

/** A queryFn that fails at once while `failing.on`, logging the time of every attempt. */
function flaky(failing, log, t0) {
	return () => {
		log.push(((Date.now() - t0) / 1000).toFixed(0));
		return failing.on ? Promise.reject(new Error('boom')) : Promise.resolve(`ok@${log.length}`);
	};
}

section('A. default retry: a first load that always fails');
{
	const client = new QueryClient();
	client.mount();
	const log = [];
	const t0 = Date.now();
	const observer = new QueryObserver(client, {
		queryKey: ['a'],
		queryFn: flaky({ on: true }, log, t0)
	});
	const unsubscribe = observer.subscribe(() => {});
	await settle();
	say(`after attempt 1 fails:   ${brief(observer.getCurrentResult())}`);
	await advance(1_000);
	say(`after attempt 2 fails:   ${brief(observer.getCurrentResult())}`);
	await advance(2_000);
	say(`after attempt 3 fails:   ${brief(observer.getCurrentResult())}`);
	await advance(4_000);
	say(`after attempt 4 fails:   ${brief(observer.getCurrentResult())}`);
	say(`attempts began at (s): ${log.join(', ')}`);
	await advance(30 * 60_000);
	say(
		`30 min later, still observed, no interval: attempts=${log.length} (nothing retries once the retries are used up)`
	);
	unsubscribe();
}

section('B. the backoff and its cap: retry: 8');
{
	const client = new QueryClient();
	client.mount();
	const log = [];
	const t0 = Date.now();
	const observer = new QueryObserver(client, {
		queryKey: ['b'],
		queryFn: flaky({ on: true }, log, t0),
		retry: 8
	});
	const unsubscribe = observer.subscribe(() => {});
	await advance(10 * 60_000);
	const gaps = log.slice(1).map((s, i) => Number(s) - Number(log[i]));
	say(`attempts began at (s): ${log.join(', ')}`);
	say(`gaps between attempts (s): ${gaps.join(', ')}`);
	unsubscribe();
}

section('C. a background refetch that fails: what data and error hold');
{
	const client = new QueryClient();
	client.mount();
	const failing = { on: false };
	const log = [];
	const t0 = Date.now();
	const observer = new QueryObserver(client, {
		queryKey: ['c'],
		queryFn: flaky(failing, log, t0),
		staleTime: 60_000
	});
	const unsubscribe = observer.subscribe(() => {});
	await settle();
	say(`loaded:                  ${brief(observer.getCurrentResult())}`);
	failing.on = true;
	void observer.refetch();
	await settle();
	say(`refetch, attempt 1 fails: ${brief(observer.getCurrentResult())}`);
	await advance(3_000);
	say(`attempt 3 has failed:    ${brief(observer.getCurrentResult())}`);
	await advance(4_000);
	const r = observer.getCurrentResult();
	say(`retries used up:         ${brief(r)}`);
	say(
		`  isRefetchError=${r.isRefetchError} isLoadingError=${r.isLoadingError} dataUpdatedAt<errorUpdatedAt=${r.dataUpdatedAt < r.errorUpdatedAt}`
	);
	await advance(30 * 60_000);
	say(`30 min later: attempts=${log.length}`);
	failing.on = false;
	void observer.refetch();
	await settle();
	say(`a later refetch succeeds: ${brief(observer.getCurrentResult())}`);
	unsubscribe();
}

section('D. the same failure on a query with a refetchInterval of 12 s');
{
	const client = new QueryClient();
	client.mount();
	const log = [];
	const t0 = Date.now();
	const observer = new QueryObserver(client, {
		queryKey: ['d'],
		queryFn: flaky({ on: true }, log, t0),
		refetchInterval: 12_000
	});
	const unsubscribe = observer.subscribe(() => {});
	await advance(60_000);
	say(`attempts began at (s): ${log.join(', ')}`);
	say(
		`  (a tick during the retries joins the running fetch; after the error the interval starts the next fetch, with its own 3 retries)`
	);
	unsubscribe();
}

section('E. imperative reads do not retry by default');
{
	const client = new QueryClient();
	client.mount();
	const log = [];
	const t0 = Date.now();
	const outcome = client.query({ queryKey: ['e'], queryFn: flaky({ on: true }, log, t0) }).then(
		(v) => `resolved ${v}`,
		(e) => `rejected ${e.message}`
	);
	await advance(60_000);
	say(`client.query(): ${await outcome}, attempts=${log.length}`);
}

section('F. an error observer mounts on: retryOnMount');
for (const retryOnMount of [true, false]) {
	const client = new QueryClient();
	client.mount();
	const log = [];
	const t0 = Date.now();
	const fn = flaky({ on: true }, log, t0);
	const first = new QueryObserver(client, { queryKey: ['f'], queryFn: fn, retry: false });
	const un1 = first.subscribe(() => {});
	await settle();
	un1();
	const second = new QueryObserver(client, {
		queryKey: ['f'],
		queryFn: fn,
		retry: false,
		retryOnMount
	});
	const un2 = second.subscribe(() => {});
	await settle();
	say(
		`query in error, a new observer mounts with retryOnMount=${retryOnMount}: attempts=${log.length}`
	);
	un2();
}

done();

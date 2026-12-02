// RTK Query (@reduxjs/toolkit 2.16.0), core only: a store, `initiate` as the subscription and
// `select` as the reader. The React hook's extra fields (`currentData`, `isFetching`, and its own
// `isLoading`/`isSuccess`) are worked out by `hookView`, a copy of `queryStatePreSelector`
// (packages/toolkit/src/query/react/buildHooks.ts:1635-1701 at v2.16.0): the hook keeps its last
// result across argument changes, and so does `hookView`.
import { configureStore } from '@reduxjs/toolkit';
import { createApi, skipToken } from '@reduxjs/toolkit/query';
import { line, manualFetcher, settle } from './lib.mjs';

console.log('PROBE rtk-query');

function setup({ invalidationBehavior, keepUnusedDataFor } = {}) {
	const f = manualFetcher();
	const other = manualFetcher();
	const m = manualFetcher();
	const wrap = (p) =>
		p.then(
			(data) => ({ data }),
			(e) => ({ error: { message: e.message } })
		);
	const api = createApi({
		reducerPath: 'api',
		baseQuery: () => ({ data: null }),
		tagTypes: ['Balance', 'Other'],
		...(invalidationBehavior ? { invalidationBehavior } : {}),
		...(keepUnusedDataFor !== undefined ? { keepUnusedDataFor } : {}),
		endpoints: (b) => ({
			balance: b.query({ queryFn: (id) => wrap(f.fetcher(id)), providesTags: ['Balance'] }),
			other: b.query({ queryFn: (id) => wrap(other.fetcher(id)), providesTags: ['Other'] }),
			send: b.mutation({ queryFn: (x) => wrap(m.fetcher(x)), invalidatesTags: ['Balance'] })
		})
	});
	const store = configureStore({
		reducer: { api: api.reducer },
		middleware: (gdm) =>
			gdm({ serializableCheck: false, immutableCheck: false }).concat(api.middleware)
	});
	return { api, store, f, other, m };
}

function makeHookView(api, store) {
	let last;
	return (arg) => {
		const cur = api.endpoints.balance.select(arg)(store.getState());
		let data = cur.data;
		if (data === undefined) data = last?.data;
		const hasData = data !== undefined;
		const isFetching = cur.isLoading;
		const isLoading =
			(!last || last.isLoading || last.isUninitialized || last.isError) && !hasData && isFetching;
		const isSuccess =
			cur.isSuccess ||
			(hasData && ((isFetching && cur.error === undefined) || cur.isUninitialized));
		last = { ...cur, data, currentData: cur.data, isFetching, isLoading, isSuccess };
		return last;
	};
}

const core = (api, store, arg) => {
	const s = api.endpoints.balance.select(arg)(store.getState());
	return {
		status: s.status,
		data: s.data,
		error: s.error,
		isUninitialized: s.isUninitialized,
		isLoading: s.isLoading,
		isSuccess: s.isSuccess,
		isError: s.isError,
		fulfilledTimeStamp: s.fulfilledTimeStamp === undefined ? undefined : 'set'
	};
};
const hook = (v) => ({
	data: v.data,
	currentData: v.currentData,
	error: v.error,
	isUninitialized: v.isUninitialized,
	isLoading: v.isLoading,
	isFetching: v.isFetching,
	isSuccess: v.isSuccess,
	isError: v.isError
});
const both = (label, api, store, view, arg) => {
	line(label + ' [core]', core(api, store, arg));
	line(' '.repeat(label.length) + ' [hook]', hook(view(arg)));
};

// --- The twelve situations -------------------------------------------------------------
console.log(' situations');
{
	const { api, store, f } = setup();
	const view = makeHookView(api, store);

	both('1 nothing asked (skipToken)', api, store, view, skipToken);
	line('2 never subscribed, arg 9 [core]', core(api, store, 9));

	let sub = store.dispatch(api.endpoints.balance.initiate(1));
	both('3 first read running', api, store, view, 1);
	f.last().resolve('one');
	await sub;
	both('5 value, idle', api, store, view, 1);
	const r6 = sub.refetch();
	both('6 value, refetch running', api, store, view, 1);
	f.last().reject(new Error('boom'));
	await r6;
	both('10 refetch failed, older value', api, store, view, 1);
	const r11 = sub.refetch();
	both('11 failed, older value, retry running', api, store, view, 1);
	f.last().resolve('one again');
	await r11;
	both('   retry succeeded', api, store, view, 1);

	// 7. arguments change: the hook unsubscribes from 1 and subscribes to 2 while keeping its last result
	sub.unsubscribe();
	sub = store.dispatch(api.endpoints.balance.initiate(2));
	both('7 args changed 1 -> 2', api, store, view, 2);
	f.last().reject(new Error('two failed'));
	await sub;
	both('  its read failed', api, store, view, 2);
	line('  calls after the failure (no retry on its own)', String(f.calls.length));

	// 8, 9
	const view2 = makeHookView(api, store);
	const sub3 = store.dispatch(api.endpoints.balance.initiate(3));
	view2(3);
	f.last().reject(new Error('first failed'));
	await sub3;
	both('8 failed, nothing to show', api, store, view2, 3);
	const r9 = sub3.refetch();
	both('9 failed, nothing, retry running', api, store, view2, 3);
	f.last().reject(new Error('again'));
	await r9;

	// 12: is there a way to drop one subscribed entry and read it again?
	store.dispatch(api.util.resetApiState());
	both('12? resetApiState() (the whole api)', api, store, view2, 3);
	await settle();
	line('  did the middleware read it again by itself?', { status: core(api, store, 3).status });
	sub.unsubscribe();
	sub3.unsubscribe();
}

// --- R5: a query in flight when a mutation's invalidatesTags fires ------------------------
for (const invalidationBehavior of ['delayed', 'immediately']) {
	console.log(
		` invalidatesTags while a query is in flight, invalidationBehavior: '${invalidationBehavior}'`
	);
	const { api, store, f, m } = setup({ invalidationBehavior });
	const sub = store.dispatch(api.endpoints.balance.initiate(1));
	f.calls[0].resolve('v0');
	await sub;
	const seen = [];
	const note = () => {
		const s = api.endpoints.balance.select(1)(store.getState());
		const now = `${s.status}:${s.data}`;
		if (seen[seen.length - 1] !== now) seen.push(now);
	};
	store.subscribe(note);

	const pre = sub.refetch(); // call 2: begun before the mutation
	const mut = store.dispatch(api.endpoints.send.initiate('tx'));
	m.last().resolve('mined');
	await mut;
	await settle();
	line('mutation fulfilled, call 2 still in flight', {
		calls: f.calls.length,
		...pick(core(api, store, 1))
	});
	const joined = sub.refetch();
	line('refetch() now (after the mutation)', { calls: f.calls.length });
	f.calls[1].resolve('STALE: read before the mutation');
	await pre;
	await joined;
	await settle(8); // listeners are told in batches (autoBatchEnhancer: a 10 ms timer without requestAnimationFrame)
	line('call 2 answered', { calls: f.calls.length, ...pick(core(api, store, 1)) });
	if (f.calls[2]) {
		f.calls[2].resolve('FRESH: read after the mutation');
		await settle(8);
		line('call 3 answered', { calls: f.calls.length, ...pick(core(api, store, 1)) });
	}
	line('every status:data a store listener saw', seen.join(' -> '));
	line('what the post-mutation refetch() resolved to', { data: (await joined).data });
	sub.unsubscribe();
}

// --- 'delayed' waits for every running request of the api, 'immediately' does not --------
for (const invalidationBehavior of ['delayed', 'immediately']) {
	console.log(` an idle tagged query and an unrelated query in flight, '${invalidationBehavior}'`);
	const { api, store, f, other, m } = setup({ invalidationBehavior });
	const sub = store.dispatch(api.endpoints.balance.initiate(1));
	f.calls[0].resolve('v0');
	await sub;
	const slow = store.dispatch(api.endpoints.other.initiate('slow')); // never tagged Balance
	const mut = store.dispatch(api.endpoints.send.initiate('tx'));
	m.last().resolve('mined');
	await mut;
	await settle();
	line('mutation fulfilled, the unrelated query still running', {
		balanceCalls: f.calls.length,
		...pick(core(api, store, 1))
	});
	other.last().resolve('slow done');
	await slow;
	await settle();
	line('the unrelated query answered', {
		balanceCalls: f.calls.length,
		...pick(core(api, store, 1))
	});
	f.last().resolve('after');
	await settle();
	sub.unsubscribe();
	slow.unsubscribe();
}

// --- an invalidated entry nobody subscribes to -------------------------------------------
console.log(' invalidation of an entry with no subscriber; the last subscriber leaving');
{
	const { api, store, f, m } = setup({ keepUnusedDataFor: 0.05 });
	const sub = store.dispatch(api.endpoints.balance.initiate(1));
	f.calls[0].resolve('v0');
	await sub;
	sub.unsubscribe();
	line('unsubscribed, at once', pick(core(api, store, 1)));
	const mut = store.dispatch(api.endpoints.send.initiate('tx'));
	m.last().resolve('mined');
	await mut;
	await settle();
	line('mutation invalidated its tag', { calls: f.calls.length, ...pick(core(api, store, 1)) });

	const sub2 = store.dispatch(api.endpoints.balance.initiate(2));
	f.last().resolve('v2');
	await sub2;
	sub2.unsubscribe();
	await settle(40);
	line('keepUnusedDataFor 0.05 s after the last unsubscribe', pick(core(api, store, 2)));
}

// --- structural sharing, and sharing of one request ---------------------------------------
console.log(' sharing and identity');
{
	const { api, store, f } = setup();
	const a = store.dispatch(api.endpoints.balance.initiate({ b: 2, a: 1 }));
	const b = store.dispatch(api.endpoints.balance.initiate({ a: 1, b: 2 }));
	line('two subscriptions, equal args (key order differs)', { calls: f.calls.length });
	f.last().resolve({ list: [1, 2, 3], nested: { x: 1 } });
	await a;
	const held = api.endpoints.balance.select({ a: 1, b: 2 })(store.getState()).data;
	const r = a.refetch();
	f.last().resolve({ list: [1, 2, 3], nested: { x: 1 } });
	await r;
	const now = api.endpoints.balance.select({ a: 1, b: 2 })(store.getState()).data;
	line('refetch brought a deep-equal object: same reference kept?', String(now === held));
	const r2 = a.refetch();
	f.last().resolve({ list: [1, 2, 3], nested: { x: 2 } });
	await r2;
	const next = api.endpoints.balance.select({ a: 1, b: 2 })(store.getState()).data;
	line('one leaf changed: unchanged branch keeps its reference?', String(next.list === held.list));
	a.unsubscribe();
	b.unsubscribe();
}

function pick(s) {
	return { status: s.status, data: s.data };
}

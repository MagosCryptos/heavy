// R3 and R4. Freshness, the refetch-on-X triggers, the auto-refetch plugin, a hidden tab.
// The DOM globals must exist before `vue` and `@pinia/colada` are evaluated (Vue keeps
// `document`, Pinia Colada decides IS_CLIENT), so everything is imported dynamically, in order.
const { goOnline, setVisibility, win } = await import('./dom.mjs');
const { advance, fetcher, flush, head, say, seeEntry, t } = await import('./lib.mjs');
const { createApp, defineComponent, effectScope, h, ref } = await import('vue');
const { createPinia } = await import('pinia');
const { PiniaColada, useQuery, useQueryCache } = await import('@pinia/colada');
const { PiniaColadaAutoRefetch } = await import('@pinia/colada-plugin-auto-refetch');

console.log('PROBE p03-stale-refetch');

/** An app whose root shows `Child` (a component that calls useQuery) while `shown` is true. */
function mountApp(options, { plugins = [], children = 1 } = {}) {
	const shown = ref(true);
	const Child = defineComponent({
		setup() {
			const q = useQuery(options);
			return () => h('p', String(q.data.value));
		}
	});
	const app = createApp({
		render: () =>
			shown.value ? Array.from({ length: children }, (_, i) => h(Child, { key: i })) : null
	});
	const pinia = createPinia();
	app.use(pinia);
	app.use(PiniaColada, { plugins });
	const el = win.document.createElement('div');
	app.mount(el);
	const queryCache = app.runWithContext(() => useQueryCache(pinia));
	return { app, shown, queryCache, el };
}
const start = t();
const at = () => `t+${t() - start}`;

head('staleTime (default 5 000) and refetchOnMount (default true)');
{
	const f = fetcher();
	const { shown, queryCache, app } = mountApp({ key: ['k'], query: f.fn });
	await flush();
	f.calls[0].resolve('v1');
	await flush();
	const entry = queryCache.get(['k']);
	say(`${at()} mounted and landed: fetches`, `${f.calls.length} | ${seeEntry(entry)}`);
	shown.value = false;
	await advance(4_999);
	shown.value = true;
	await flush();
	say(`${at()} unmounted, mounted again 4 999 ms after the data: fetches`, String(f.calls.length));
	shown.value = false;
	await advance(1);
	shown.value = true;
	await flush();
	say(
		`${at()} mounted again 5 000 ms after the data: fetches`,
		`${f.calls.length} | stale=${entry.stale}`
	);
	say('while mounted and stale, nothing refetches on its own: 60 s later', '');
	f.calls[1].resolve('v2');
	await advance(60_000);
	say(`${at()} fetches`, `${f.calls.length} | ${seeEntry(entry)}`);
	app.unmount();
}

head("refetchOnMount: 'always' and false");
{
	const f = fetcher();
	const always = mountApp({ key: ['k'], query: f.fn, refetchOnMount: 'always' });
	await flush();
	say("'always', first mount: fetches", String(f.calls.length));
	f.calls.at(-1).resolve('v1');
	await flush();
	const n = f.calls.length;
	always.shown.value = false;
	await flush();
	always.shown.value = true;
	await flush();
	say("'always', mounted again while fresh: new fetches", String(f.calls.length - n));
	always.app.unmount();

	const g = fetcher();
	const never = mountApp({ key: ['k'], query: g.fn, refetchOnMount: false });
	await flush();
	say('false, first mount with nothing held: fetches', String(g.calls.length));
	g.calls[0].resolve('v1');
	await advance(10_000);
	never.shown.value = false;
	await flush();
	never.shown.value = true;
	await flush();
	say('false, mounted again while stale (10 s old): fetches', String(g.calls.length));
	never.app.unmount();
}

head('refetchOnWindowFocus (visibilitychange) and refetchOnReconnect (online)');
{
	const f = fetcher();
	const { queryCache, app } = mountApp({ key: ['k'], query: f.fn });
	await flush();
	f.calls[0].resolve('v1');
	await flush();
	setVisibility('hidden');
	await advance(1_000);
	setVisibility('visible');
	await flush();
	say('visible again 1 s after the data (fresh): fetches', String(f.calls.length));
	setVisibility('hidden');
	await advance(10_000);
	say('hidden for 10 s (stale): fetches', String(f.calls.length));
	setVisibility('visible');
	await flush();
	say('visible again while stale: fetches', String(f.calls.length));
	f.calls.at(-1).resolve('v2');
	await advance(10_000);
	goOnline();
	await flush();
	say("'online' event while stale: fetches", String(f.calls.length));
	f.calls.at(-1).resolve('v3');
	await flush();
	void queryCache;
	app.unmount();
}

head('two components, one key: one visibilitychange');
{
	const f = fetcher();
	const { app } = mountApp({ key: ['k'], query: f.fn }, { children: 2 });
	await flush();
	f.calls[0].resolve('v1');
	await advance(10_000);
	setVisibility('hidden');
	setVisibility('visible');
	await flush();
	say('fetches started by the event (two listeners, refresh joins)', String(f.calls.length - 1));
	app.unmount();
}

head(
	'auto-refetch plugin: autoRefetch: true (one timer per entry, staleTime after each fetch settles)'
);
{
	const a = fetcher('a');
	const starts = [];
	const resolveAll = () => a.calls.forEach((c) => c.resolve(`v${c.n}`));
	const base = t();
	const { app, queryCache } = mountApp(
		{
			key: ['a'],
			query: (ctx) => (starts.push(t() - base), a.fn(ctx)),
			autoRefetch: true,
			staleTime: 5_000
		},
		{ plugins: [PiniaColadaAutoRefetch()] }
	);
	await flush();
	resolveAll();
	for (let i = 0; i < 4; i++) {
		await advance(5_000);
		resolveAll();
		await flush();
	}
	say('fetch starts (ms)', starts.join(', '));
	setVisibility('hidden');
	const before = a.calls.length;
	for (let i = 0; i < 3; i++) {
		await advance(5_000);
		resolveAll();
		await flush();
	}
	say('fetches in 15 s with the tab hidden', String(a.calls.length - before));
	setVisibility('visible');
	await flush();
	void queryCache;
	app.unmount();
	const after = a.calls.length;
	await advance(20_000);
	say('fetches in 20 s after unmount', String(a.calls.length - after));
}

head('auto-refetch plugin: two entries first fetched 2 s apart, autoRefetch: 12 000');
{
	const log = [];
	const base = t();
	const make = (name) => ({
		key: [name],
		query: async () => (log.push(`${name}@${t() - base}`), name),
		autoRefetch: 12_000
	});
	const first = mountApp(make('a'), { plugins: [PiniaColadaAutoRefetch()] });
	await advance(2_000);
	// a second query in the same app
	const scope = first.app.runWithContext(() => {
		const s = effectScope(true);
		s.run(() => useQuery(make('b')));
		return s;
	});
	await advance(40_000);
	say('fetch starts', log.join('  '));
	scope.stop();
	first.app.unmount();
}

head('auto-refetch plugin: a slow fetch (3 s) with autoRefetch: 5 000');
{
	const log = [];
	const base = t();
	const { app } = mountApp(
		{
			key: ['slow'],
			query: () => new Promise((r) => (log.push(t() - base), setTimeout(() => r('v'), 3_000))),
			autoRefetch: 5_000
		},
		{ plugins: [PiniaColadaAutoRefetch()] }
	);
	await advance(30_000);
	say('fetch starts (ms): the period is counted from when a fetch settles', log.join(', '));
	app.unmount();
}
process.exit(0);

// Shared by every probe: an app that is never mounted (for `inject` and the plugin), effect
// scopes as consumers, fetchers that settle by hand, and one line per observation.
import { clock, t } from './clock.mjs';
import { createApp, effectScope, nextTick } from 'vue';
import { createPinia } from 'pinia';
import { PiniaColada, useMutationCache, useQueryCache } from '@pinia/colada';

export { clock, t };

/** Console warnings and errors are part of what a probe shows (the library's diagnostics). */
const short = (a) => {
	const s = a instanceof Error ? `${a.name}: ${a.message}` : typeof a === 'string' ? a : fmt(a);
	return s.split('\n')[0].slice(0, 220);
};
for (const level of ['warn', 'error', 'debug']) {
	console[level] = (...args) => console.log(`    [console.${level}] ${args.map(short).join(' ')}`);
}

export function setup({ plugins = [], queryOptions, mutationOptions } = {}) {
	const app = createApp({ render: () => null });
	const pinia = createPinia();
	app.use(pinia);
	app.use(PiniaColada, { plugins, queryOptions, mutationOptions });
	const queryCache = app.runWithContext(() => useQueryCache(pinia));
	const mutationCache = app.runWithContext(() => useMutationCache(pinia));
	/** Runs `fn` in a new detached effect scope with the app's injection context. */
	const inScope = (fn) => {
		const scope = effectScope(true);
		const ret = app.runWithContext(() => scope.run(fn));
		return { ret, scope };
	};
	/** Runs `fn` with the app's injection context and no effect scope at all. */
	const noScope = (fn) => app.runWithContext(fn);
	return { app, pinia, queryCache, mutationCache, inScope, noScope };
}

/** A query function that settles by hand. `calls[i]` is the i-th call. */
export function fetcher(label = 'fetch') {
	const calls = [];
	const fn = (ctx) =>
		new Promise((resolve, reject) => {
			const n = calls.length + 1;
			calls.push({ n, resolve, reject, signal: ctx?.signal, at: t() });
		});
	return { fn, calls, label };
}

/** Lets promises and Vue's scheduler run; moves no timer. */
export async function flush() {
	for (let i = 0; i < 30; i++) await Promise.resolve();
	await nextTick();
	for (let i = 0; i < 30; i++) await Promise.resolve();
}

/** Moves the fake clock and lets what the timers started run. */
export async function advance(ms) {
	await clock.tickAsync(ms);
	await flush();
}

export function fmt(v) {
	if (v instanceof Error) return `${v.name}(${v.message})`;
	if (typeof v === 'bigint') return `${v}n`;
	if (v === undefined) return 'undefined';
	if (typeof v === 'function') return 'fn';
	if (typeof v === 'symbol') return v.toString();
	if (v && typeof v === 'object') {
		if (Array.isArray(v)) return `[${v.map(fmt).join(', ')}]`;
		return `{${Object.entries(v)
			.map(([k, x]) => `${k}: ${fmt(x)}`)
			.join(', ')}}`;
	}
	return JSON.stringify(v);
}

/** What a `useQuery()` result shows, and the entry behind it (when given). */
export function see(q, entry) {
	const shown = {
		status: q.status.value,
		asyncStatus: q.asyncStatus.value,
		data: q.data.value,
		error: q.error.value,
		isPending: q.isPending.value,
		isLoading: q.isLoading.value,
		isPlaceholderData: q.isPlaceholderData.value
	};
	return fmt(shown) + (entry ? ' | entry ' + seeEntry(entry) : '');
}

export function seeEntry(entry) {
	return fmt({
		when: entry.when ? `t+${entry.when - 1_700_000_000_000}` : 0,
		stale: entry.stale,
		active: entry.active,
		pending: entry.pending
			? `call begun t+${entry.pending.when - 1_700_000_000_000}${entry.pending.abortController.signal.aborted ? ' (aborted)' : ''}`
			: null
	});
}

export const say = (label, value) =>
	console.log(
		value === undefined
			? `  ${label}`
			: `  ${label}: ${typeof value === 'string' ? value : fmt(value)}`
	);
export const head = (title) => console.log(`\n ${title}`);

/** Settles a promise into a string, for printing what an imperative call returned. */
export async function outcome(promise) {
	let result = 'still pending';
	promise.then(
		(v) => (result = `resolved ${fmt(v)}`),
		(e) => (result = `rejected ${fmt(e)}`)
	);
	await flush();
	return () => result;
}

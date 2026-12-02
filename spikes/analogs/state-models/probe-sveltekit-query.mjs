// SvelteKit 3.4.0 remote functions, client side: the `Query` class
// (node_modules/@sveltejs/kit/src/runtime/client/remote-functions/query/instance.svelte.js) run on
// its own with svelte 5.59.1. The file is taken as shipped; only its five import lines of SvelteKit's own modules are
// replaced by stand-ins (no router, no fetch), and it is compiled with svelte's compileModule.
//
// What the probe plays itself is the transport. In the shipped code a query's value does not come
// back through its fetch function's promise: `remote_request` hands every `q[key]` of a response
// to `resource.set(v)` (shared.svelte.js:145-151 and 161-168), for the query's own GET and for a
// command's single-flight refresh alike. `answer()` below does the same: set, then resolve.
import { readFileSync, writeFileSync, rmSync } from 'node:fs';
import { compileModule } from 'svelte/compiler';
import { deferred, line, settle } from './lib.mjs';

console.log('PROBE sveltekit-query');

const file = new URL(
	'./node_modules/@sveltejs/kit/src/runtime/client/remote-functions/query/instance.svelte.js',
	import.meta.url
);
let source = readFileSync(file, 'utf8');
const swap = (from, to) => {
	if (!source.includes(from)) throw new Error(`import line not found: ${from}`);
	source = source.replace(from, to);
};
swap(
	"import { query_responses, handle_error } from '../../client.js';",
	'const query_responses = {}; const handle_error = async (e) => ({ message: e.message });'
);
swap(
	"import { HandledHttpError } from '@sveltejs/kit/internal';",
	'class HandledHttpError extends Error { constructor(body) { super(body.message); this.body = body; } }'
);
swap(
	"import { QUERY_OVERRIDE_KEY } from '../shared.svelte.js';",
	"const QUERY_OVERRIDE_KEY = Symbol('override');"
);
swap("import { noop } from '../../../../utils/functions.js';", 'const noop = () => {};');
swap(
	"import { with_resolvers } from '../../../../utils/promise.js';",
	'const with_resolvers = () => Promise.withResolvers();'
);
globalThis.location = { href: 'http://probe.invalid/' };

const compiled = compileModule(source, {
	generate: 'client',
	dev: false,
	filename: 'instance.svelte.js'
});
const out = new URL('./.kit-query.compiled.mjs', import.meta.url);
// under bun `svelte` resolves to its server entry, whose tick and untrack are stand-ins: point at the client's
const svelteImport = "import { tick, untrack } from 'svelte';";
if (!compiled.js.code.includes(svelteImport))
	throw new Error('svelte import not found in the compiled module');
writeFileSync(
	out,
	compiled.js.code.replace(svelteImport, "import { tick, untrack } from 'svelte/internal/client';")
);
const { Query } = await import(out.href);
const $ = await import('svelte/internal/client');
rmSync(out);

function make() {
	const calls = [];
	let q;
	// as CacheController.ensure_entry does (cache.svelte.js:85-87)
	const cleanup = $.effect_root(() => {
		q = new Query('probe/key', () => {
			const d = deferred();
			calls.push(d);
			return d.promise;
		});
	});
	const answer = (call, value) => {
		q.set(value);
		call.resolve();
	};
	return { q, calls, answer, cleanup };
}
const see = (q) => ({ current: q.current, ready: q.ready, loading: q.loading, error: q.error });

console.log(' situations');
{
	const { q, calls, answer, cleanup } = make();
	await settle();
	line('2 made, never read', { fetchCalls: calls.length });
	line('3 first look (a read of any field starts it)', see(q));
	await settle();
	line('  a tick later', { fetchCalls: calls.length, ...see(q) });
	answer(calls[0], 'one');
	await settle();
	line('5 value, idle', see(q));
	const r6 = q.refresh();
	line('6 refresh(): value, read running', see(q));
	calls[1].reject(new Error('boom'));
	await r6.catch(() => {});
	await settle();
	line('10 refresh failed, older value', see(q));
	q.refresh().catch(() => {});
	line('11 failed, older value, refresh running', see(q));
	answer(calls[2], 'one again');
	await settle();
	line('   answered', see(q));
	line('  fetch calls made by the query on its own', String(calls.length - 3));
	cleanup();
}
{
	const { q, calls, cleanup } = make();
	q.loading;
	await settle();
	calls[0].reject(new Error('first failed'));
	await settle();
	line('8 failed, nothing to show', see(q));
	q.refresh().catch(() => {});
	line('9 failed, nothing, refresh running', see(q));
	await settle(20);
	line('  fetch calls after 60 ms (no retry of its own)', String(calls.length));
	cleanup();
}

console.log(' two reads in flight: one begun before a command, one its refresh');
for (const order of ['older answers first', 'newer answers first']) {
	const { q, calls, answer, cleanup } = make();
	q.loading;
	await settle();
	answer(calls[0], 'v0');
	await settle();
	q.refresh(); // call 2: begun before the command
	q.refresh(); // call 3: begun after it
	line(`both running (${order})`, { fetchCalls: calls.length, ...see(q) });
	if (order === 'older answers first') {
		answer(calls[1], 'STALE: read before the command');
		await settle();
		line('call 2 answered', see(q));
		answer(calls[2], 'FRESH: read after the command');
		await settle();
		line('call 3 answered', see(q));
	} else {
		answer(calls[2], 'FRESH: read after the command');
		await settle();
		line('call 3 answered', see(q));
		answer(calls[1], 'STALE: read before the command');
		await settle();
		line('call 2 answered last', see(q));
	}
	cleanup();
}

console.log(
	' the same race when the value comes back through the fetch promise (query.batch does)'
);
{
	const calls = [];
	let q;
	const cleanup = $.effect_root(() => {
		q = new Query('probe/batch', () => {
			const d = deferred();
			calls.push(d);
			return d.promise;
		});
	});
	q.loading;
	await settle();
	calls[0].resolve('v0');
	await settle();
	q.refresh();
	q.refresh();
	calls[2].resolve('FRESH');
	await settle();
	line('newer answered', see(q));
	calls[1].resolve('STALE');
	await settle();
	line('older answered last', see(q));
	cleanup();
}

console.log(' set() and withOverride()');
{
	const { q, calls, answer, cleanup } = make();
	q.loading;
	await settle();
	answer(calls[0], 1);
	await settle();
	const release = q.withOverride((n) => n + 100);
	line('withOverride(n => n + 100)', see(q));
	q.refresh();
	answer(calls[1], 2);
	await settle();
	line('a refresh landed under the override', see(q));
	release();
	line('override released', see(q));
	q.refresh();
	q.set(7);
	line('set(7) while a refresh is in flight', see(q));
	cleanup();
}

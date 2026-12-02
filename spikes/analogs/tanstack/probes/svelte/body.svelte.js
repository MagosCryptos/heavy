// Compiled by ../p10-svelte.mjs with svelte/compiler (runes) into node_modules/.compiled/probe/,
// then run against the client build of svelte. `createQuery` is @tanstack/svelte-query 6.4.7's own
// dist, compiled the same way into node_modules/.compiled/svelte-query/: the import below is
// relative to where this file is compiled to, not to where it is written.
import { flushSync } from 'svelte';
import { QueryClient, environmentManager } from '@tanstack/query-core';
import { createQuery } from '../svelte-query/createQuery.js';

environmentManager.setIsServer(() => false);
const say = (...args) => console.log(...args);
const tick = () => new Promise((resolve) => setTimeout(resolve, 0));

function fetcher() {
	const calls = [];
	const fn = ({ queryKey }) =>
		new Promise((resolve) => {
			calls.push({ key: queryKey.join('/'), resolve });
		});
	fn.calls = calls;
	return fn;
}
const observers = (client, key) =>
	client.getQueryCache().find({ queryKey: key })?.getObserversCount() ?? 'no query';

export async function run() {
	say('\n-- A. createQuery at module level: no component, no effect root');
	{
		const client = new QueryClient();
		const fn = fetcher();
		try {
			createQuery(
				() => ({ queryKey: ['a'], queryFn: fn }),
				() => client
			);
			say('constructed');
		} catch (error) {
			say(`throws: ${String(error.message).split('\n')[0]}`);
		}
		say(`queryFn calls=${fn.calls.length} observers on the query=${observers(client, ['a'])}`);
	}

	say('\n-- B. createQuery inside $effect.root, its result read by nothing');
	{
		const client = new QueryClient();
		const fn = fetcher();
		let query;
		const destroy = $effect.root(() => {
			query = createQuery(
				() => ({ queryKey: ['b'], queryFn: fn }),
				() => client
			);
		});
		flushSync();
		await tick();
		say(
			`nothing has read the result: queryFn calls=${fn.calls.length} observers=${observers(client, ['b'])} (it subscribes as it is made)`
		);
		say(
			`read outside any effect: status=${query.status} fetchStatus=${query.fetchStatus} data=${query.data} (no throw)`
		);
		fn.calls[0].resolve('v1');
		await tick();
		flushSync();
		say(
			`after the fetch lands, read outside any effect again: status=${query.status} data=${query.data}`
		);
		const doubled = $derived(query.data + query.data);
		say(`read through a $derived no effect owns: ${doubled} (no throw)`);
		destroy();
		flushSync();
		await tick();
		say(
			`the effect root is destroyed: observers=${observers(client, ['b'])} (onDestroy is the unsubscribe, and there is no component)`
		);
		void client.invalidateQueries({ queryKey: ['b'] });
		await tick();
		say(
			`  invalidateQueries after the destroy: queryFn calls=${fn.calls.length} (still an active query: it refetches)`
		);
	}

	say('\n-- C. reactive options: the key comes from $state');
	{
		const client = new QueryClient();
		const fn = fetcher();
		let amount = $state('1');
		let query;
		const seen = [];
		const destroy = $effect.root(() => {
			query = createQuery(
				() => ({ queryKey: ['c', amount], queryFn: fn }),
				() => client
			);
			$effect(() => {
				seen.push(`${query.status}/${query.fetchStatus}/${query.data}`);
			});
		});
		flushSync();
		await tick();
		fn.calls[0].resolve('quote-1');
		await tick();
		flushSync();
		amount = '2';
		say(
			`same tick after amount = '2' (before effects run): data=${query.data} status=${query.status}`
		);
		flushSync();
		say(
			`after flushSync: data=${query.data} status=${query.status} fetchStatus=${query.fetchStatus} | queryFn keys=${fn.calls.map((c) => c.key).join(', ')}`
		);
		await tick();
		say(`what an $effect reading the result saw: ${seen.join(' -> ')}`);
		destroy();
	}

	say('\n-- D. two createQuery calls with one key');
	{
		const client = new QueryClient();
		const fn = fetcher();
		const destroy = $effect.root(() => {
			createQuery(
				() => ({ queryKey: ['d'], queryFn: fn }),
				() => client
			);
			createQuery(
				() => ({ queryKey: ['d'], queryFn: fn }),
				() => client
			);
		});
		flushSync();
		await tick();
		say(`queryFn calls=${fn.calls.length} observers on the one query=${observers(client, ['d'])}`);
		destroy();
	}
}

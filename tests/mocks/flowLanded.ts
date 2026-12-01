// What the flow context does when a flow succeeds, for a route test that
// replaces its `start`: invalidate the kinds of data the flow changes, then
// run the page's onSuccess with the promise of those refreshes. Imports the
// registry when it is called, so it reaches the one the mounted page registered
// with (the route tests reset the modules before each test).

import type { DataTag } from '#lib/types/index.js';

type StartCall = readonly [
	request: { recipeId: string },
	options?: { onSuccess?: (refreshed: Promise<void>) => unknown }
];

/** `call` is what a replaced `start` was called with: `mockStart.mock.calls[0]` */
export async function landFlow(call: readonly unknown[] | undefined): Promise<void> {
	if (!call) throw new Error('No flow was started');
	const [request, options] = call as unknown as StartCall;
	const { invalidate } = await import('#lib/web3state/invalidation.js');
	// The recipe the context would have picked for the request
	const recipes = (await import('#lib/internals/recipes/index.js')) as unknown as Record<
		string,
		{ invalidates?: readonly DataTag[] } | undefined
	>;
	const invalidates = recipes[`${request.recipeId}Recipe`]?.invalidates;
	if (!invalidates) throw new Error(`No recipe names what "${request.recipeId}" invalidates`);
	const refreshed = invalidate(invalidates);
	await options?.onSuccess?.(refreshed);
	await refreshed;
}

// The flow context, for a test: the real one, made as `AppShell` makes it,
// with a way to start a recipe the test wrote. A page starts a flow by its
// request alone (`start(request)`), which picks one of the app's recipes; a
// test of what a flow does hands over its own steps.

import type { Recipe, TxRequest } from '#lib/internals/recipes/types.js';

type FlowContextModule = typeof import('#lib/state/transactions/flowContext.svelte.js');
type StartOptions = Parameters<InstanceType<FlowContextModule['FlowContext']>['start']>[1];

function testContext(FlowContext: FlowContextModule['FlowContext']) {
	const recipes: Record<string, Recipe<never>> = {};
	const context = new FlowContext(recipes);
	return Object.assign(context, {
		/** Start `recipe` for `request`: it is the recipe the request's `recipeId` names from here on */
		startFlow<T extends TxRequest>(request: T, recipe: Recipe<T>, options?: StartOptions) {
			recipes[`${request.recipeId}Recipe`] = recipe as Recipe<never>;
			return context.start(request, options);
		}
	});
}

/** A flow context of the test's own. Imports the module as it is called, so after the test's mocks */
export async function makeFlowContext() {
	const { FlowContext } = await import('#lib/state/transactions/flowContext.svelte.js');
	return testContext(FlowContext);
}

/**
 * What a test that mounts something replaces the context's module with
 * (`vi.mock('#lib/state/transactions/flowContext.svelte.js', sharedFlowContext)`):
 * the real module, with one context that the components take and the test
 * drives (`getFlowContext()`), whoever asks first
 */
export async function sharedFlowContext(importOriginal: () => Promise<unknown>) {
	const original = (await importOriginal()) as FlowContextModule;
	let shared: ReturnType<typeof testContext> | undefined;
	const getFlowContext = () => (shared ??= testContext(original.FlowContext));
	return { ...original, getFlowContext, setFlowContext: getFlowContext };
}

/**
 * What a test that mounts something outside `AppShell`, and starts no flow,
 * replaces the door with (`vi.mock('#lib/state/transactions/index.js', idleFlowContext)`):
 * the real door, with a context that is set and starts nothing
 */
export async function idleFlowContext(importOriginal: () => Promise<unknown>) {
	const original = (await importOriginal()) as typeof import('#lib/state/transactions/index.js');
	const context = { start: async () => false, isOpen: false, flow: null };
	return { ...original, getFlowContext: () => context };
}

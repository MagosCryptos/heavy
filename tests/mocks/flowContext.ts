// The flow context, for a test: the real one, made as `AppShell` makes it,
// with a way to start a recipe the test wrote. A page starts a flow by its
// request alone (`start(request)`), which picks one of the app's recipes; a
// test of what a flow does hands over its own steps.

import type { Recipe, TxRequest } from '#lib/internals/recipes/types.js';
import type { TestStep } from './recipe.js';

type FlowContextModule = typeof import('#lib/state/transactions/flowContext.svelte.js');
type StartOptions = Parameters<InstanceType<FlowContextModule['FlowContext']>['start']>[1];

function testContext(FlowContext: FlowContextModule['FlowContext']) {
	const recipes: Record<string, Recipe<never>> = {};
	const context = new FlowContext(recipes);
	return Object.assign(context, {
		/** Start `recipe` for `request`: it is the recipe the request's `recipeId` names from here on */
		startFlow<T extends TxRequest>(
			request: T,
			recipe: Omit<Recipe<T>, 'getSteps'> & { getSteps: (request: T) => Promise<TestStep[]> },
			options?: StartOptions
		) {
			recipes[`${request.recipeId}Recipe`] = recipe as unknown as Recipe<never>;
			return context.start(request, options);
		}
	});
}

/**
 * Tell the web3state layer what every flow of the app shares, as the root
 * layout does. Imports as it is called, so after the test's mocks, and into
 * the modules the test's page is made of (a test that resets the modules
 * calls it again)
 */
export async function tellFlowSettings(): Promise<void> {
	const { configure } = await import('#lib/web3state/index.js');
	const { FLOW_SETTINGS } = await import('#lib/state/transactions/flowSettings.js');
	const { READ_CONFIG } = await import('#lib/state/sources/chainSettings.js');
	configure({ wagmi: READ_CONFIG, flows: FLOW_SETTINGS });
}

/** A flow context of the test's own, in an app told its flow settings */
export async function makeFlowContext() {
	await tellFlowSettings();
	const { FlowContext } = await import('#lib/state/transactions/flowContext.svelte.js');
	return testContext(FlowContext);
}

/**
 * A stand-in for the flow context, for a test of something that starts flows
 * and is mounted through `FlowContextHost`: what `start` is called with is
 * the test's to check, and nothing is on screen. With no `start`, it starts
 * nothing
 */
export function standInFlowContext<Start = () => Promise<boolean>>(
	start: Start = (async () => false) as Start
) {
	return { start, flow: null };
}

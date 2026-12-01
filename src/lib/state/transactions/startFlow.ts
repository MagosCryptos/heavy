// Start the flow a request is for. A request says which recipe it is for
// (`recipeId`), and each recipe is named for it (`earnDepositRecipe`), so a
// page names none: it can't hand one kind of request to another kind's recipe.

import * as recipes from '#lib/internals/recipes/index.js';
import type { TxRequest } from '#lib/internals/recipes/types.js';
import type { DefinedRecipe } from '#lib/internals/recipes/defineRecipe.js';
import { txContext } from './txContext.svelte.js';

/** Every kind of request has the recipe named for it, written for that request: a missing or mismatched one fails here */
const RECIPES: {
	[Id in TxRequest['recipeId'] as `${Id}Recipe`]: DefinedRecipe<
		Extract<TxRequest, { recipeId: Id }>
	>;
} = recipes;

/** Resolves whether this flow completed in its first run (see `txContext.startFlow`) */
export function startFlow<T extends TxRequest>(
	request: T,
	options?: Parameters<typeof txContext.startFlow>[2]
): Promise<boolean> {
	const recipe = RECIPES[`${request.recipeId}Recipe`] as unknown as DefinedRecipe<T>;
	return txContext.startFlow(request, recipe, options);
}

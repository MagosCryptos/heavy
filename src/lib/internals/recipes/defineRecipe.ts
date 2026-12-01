// What a recipe is: what a flow is made from, for one kind of request. The
// request type is fixed here, and every method reads the request the flow was
// started with rather than one the recipe closed over; the flow context pairs
// each kind of request with the recipe named for it
// (`state/transactions/flowContext.svelte.ts`).

import { assertTroveOwner } from '#lib/internals/troves/troveData.js';
import type { OwnTroveRequest, Recipe, TxRequest } from './types.js';

/** A defined recipe always says where Back and success lead */
export type DefinedRecipe<T extends TxRequest> = Required<Recipe<T>>;

/** A recipe as written: success leads to the dashboard unless it says otherwise */
export interface RecipeSpec<T extends TxRequest> extends Omit<DefinedRecipe<T>, 'getSuccessLink'> {
	getSuccessLink?: DefinedRecipe<T>['getSuccessLink'];
}

/**
 * A recipe for a request that acts on a trove of the account says `ownTrove:
 * true`, and one for any other request cannot: the steps are not built unless
 * the trove is the signer's. The troveId comes from whatever the loan page had
 * on screen and the signer is whoever is connected now; nothing downstream
 * re-checks that they belong together, and adding collateral or repaying is
 * permitted to any caller (see assertTroveOwner).
 */
export function defineRecipe<T extends OwnTroveRequest>(
	spec: RecipeSpec<T> & { ownTrove: true }
): DefinedRecipe<T>;
export function defineRecipe<T extends Exclude<TxRequest, OwnTroveRequest>>(
	spec: RecipeSpec<T>
): DefinedRecipe<T>;
export function defineRecipe<T extends TxRequest>(
	spec: RecipeSpec<T> & { ownTrove?: true }
): DefinedRecipe<T> {
	const { ownTrove, ...definition } = spec;
	return {
		getSuccessLink: () => ({ path: '/', label: 'View Dashboard' }),
		...definition,
		getSteps: ownTrove ? afterOwnerCheck(definition.getSteps) : definition.getSteps
	};
}

/** Steps that are built only for a trove the request's account owns */
function afterOwnerCheck<T extends TxRequest>(
	getSteps: DefinedRecipe<T>['getSteps']
): DefinedRecipe<T>['getSteps'] {
	return async (request) => {
		// Only a recipe for an OwnTroveRequest gets here (the overloads of defineRecipe)
		const { branchId, troveId, account } = request as T & OwnTroveRequest;
		await assertTroveOwner(branchId, BigInt(troveId), account);
		return getSteps(request);
	};
}

/** The title the modal shows for `request` */
export function recipeTitle<T extends TxRequest>(flow: Recipe<T>, request: T): string {
	return typeof flow.title === 'function' ? flow.title(request) : flow.title;
}

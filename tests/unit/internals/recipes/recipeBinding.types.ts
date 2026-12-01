// Compile-time only (`bun run check`; vitest does not run it): what a recipe
// has to say of itself. That each kind of request is paired with the recipe
// written for it is checked where the pairing is made (`RECIPES`,
// `state/transactions/flowContext.svelte.ts`): a page hands over a request
// and names no recipe.

import { defineRecipe, type RecipeSpec } from '#lib/internals/recipes/defineRecipe.js';
import type {
	CloseTroveRequest,
	EarnClaimRequest,
	LegacyCloseTroveRequest,
	OwnTroveRequest
} from '#lib/internals/recipes/types.js';

// A recipe for a request that names one of the account's troves says
// `ownTrove: true`, so its steps are built only for a trove the signer owns;
// one for any other request cannot say it
declare const closeSpec: RecipeSpec<CloseTroveRequest>;
declare const claimSpec: RecipeSpec<EarnClaimRequest>;
declare const legacyCloseSpec: RecipeSpec<LegacyCloseTroveRequest>;

export function aTroveRecipeSaysItChecksTheOwner() {
	void defineRecipe<CloseTroveRequest>({ ...closeSpec, ownTrove: true });
	// @ts-expect-error a recipe for a trove has to say it checks the owner
	void defineRecipe<CloseTroveRequest>(closeSpec);
	// @ts-expect-error an earn recipe names no trove to check
	void defineRecipe<EarnClaimRequest>({ ...claimSpec, ownTrove: true });
	// A legacy trove is on other contracts: assertTroveOwner would read the wrong NFT
	void defineRecipe<LegacyCloseTroveRequest>(legacyCloseSpec);
}

// The requests it checks: the ones that name a trove of the account, not the legacy one
type Both<A, B> = [A] extends [B] ? ([B] extends [A] ? true : false) : false;
export const theCheckedRequests: Both<
	OwnTroveRequest['recipeId'],
	| 'adjustTrove'
	| 'closeTrove'
	| 'adjustInterestRate'
	| 'updateLeverage'
	| 'closeLeverage'
	| 'setBatchManager'
	| 'switchBatchManager'
	| 'removeFromBatch'
> = true;

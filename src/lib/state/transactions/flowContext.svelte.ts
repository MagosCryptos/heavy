// The flow on screen: the one `Web3Flow` the modal shows, with what the app
// shows around it (a summary to confirm, the success message, where its
// buttons lead), and the rule that there is one at a time. `AppShell`, which
// mounts the modal, makes it and shares it as a Svelte context: a page or a
// component takes it with `getFlowContext()` while it initialises, and starts
// a flow with `start(request)`.
//
// What a flow does once made is the web3state layer's
// (`web3state/web3Flow.svelte.ts`), which the root layout tells what every
// flow of the app shares (`flowSettings.ts`).

import { createContext } from 'svelte';
import { Web3Flow } from '#lib/web3state/index.js';
import { wallet } from '../account/wallet.svelte.js';
import { waitingTransactions } from '../account/waitingTransactions.svelte.js';
import * as allRecipes from '#lib/internals/recipes/index.js';
import type { Recipe, RecipeLink, TxRequest, TxReviewItem } from '#lib/internals/recipes/types.js';
import { recipeTitle, type DefinedRecipe } from '#lib/internals/recipes/defineRecipe.js';

/**
 * Every kind of request has the recipe named for it (`recipeId`:
 * `earnDepositRecipe`), written for that request: a missing or mismatched one
 * fails the type check here
 */
const RECIPES: {
	[Id in TxRequest['recipeId'] as `${Id}Recipe`]: DefinedRecipe<
		Extract<TxRequest, { recipeId: Id }>
	>;
} = allRecipes;

/** What a start can attach to its flow */
interface StartOptions {
	/**
	 * Runs once, when the flow completes. That includes a completion through
	 * retry(), after start has already returned false, so a form reset belongs
	 * here rather than after `await start(…)`. It also runs after the page
	 * that started the flow has been left, since the modal outlives it.
	 * `refreshed` settles once the reads that follow the flow have, for a
	 * callback that needs the new figures
	 */
	onSuccess?: (refreshed: Promise<void>) => unknown;
	/**
	 * A summary to confirm before step 1. The modal shows it with Confirm and
	 * Cancel, and nothing is sent until Confirm
	 */
	review?: TxReviewItem[];
}

export class FlowContext {
	#flow = $state.raw<Web3Flow | null>(null);

	// The recipes it can start, by the name a request's `recipeId` gives
	readonly #recipes: Readonly<Record<string, Recipe<never> | undefined>>;

	// Which start is the latest. Building a flow's steps is async, and nothing
	// is on screen meanwhile, so the user can submit another form before the
	// first is built: the slower one must not take the screen from the newer,
	// and then prompt for a transaction the user walked away from
	#starts = 0;

	/** Whether the modal is up */
	isOpen = $state(false);
	/** What the user confirms before step 1, when the flow was started with a review */
	review = $state.raw<TxReviewItem[]>();
	successMessage = $state<string>();
	backLink = $state.raw<RecipeLink>();
	successLink = $state.raw<RecipeLink>();

	constructor(recipes: Readonly<Record<string, Recipe<never> | undefined>> = RECIPES) {
		this.#recipes = recipes;
		// A flow held or on its review stops itself when the signer changes:
		// nothing was sent, and what it shows is the account before's. It
		// leaves the screen with that
		wallet.onContextChange(() => {
			const status = this.#flow?.status;
			if (status === 'held' || status === 'review' || status === 'stopped') this.dismiss();
		});
	}

	/** The flow on screen, if one is */
	get flow(): Web3Flow | null {
		return this.#flow;
	}

	/**
	 * Start the flow `request` is for: the one its recipe gives (`recipeId`).
	 * Resolves whether this flow completed in its first run (its own, not
	 * whichever one is on screen by then). Rejects when its steps can't be
	 * built, with nothing on screen.
	 */
	async start<T extends TxRequest>(request: T, options: StartOptions = {}): Promise<boolean> {
		const recipe = this.#recipes[`${request.recipeId}Recipe`] as Recipe<T> | undefined;
		if (!recipe) throw new Error(`No recipe is named for "${request.recipeId}"`);
		const start = ++this.#starts;

		const flow = new Web3Flow({
			label: recipeTitle(recipe, request),
			account: request.account,
			steps: () => recipe.getSteps(request),
			invalidates: recipe.invalidates ?? [],
			review: options.review !== undefined,
			onSuccess: options.onSuccess
		});
		await flow.build();
		// A newer start began meanwhile, or the signer changed and the flow
		// stopped itself: it never takes the screen
		if (this.#starts !== start || flow.status === 'stopped') {
			flow.stop();
			return false;
		}

		// A flow held or still on its review is replaced, not confirmed, and
		// one still running is no longer followed
		this.#flow?.stop();
		this.#flow = flow;
		this.review = options.review;
		this.successMessage = recipe.getSuccessMessage(request);
		this.backLink = recipe.getBackLink?.(request);
		this.successLink = recipe.getSuccessLink?.(request);
		this.isOpen = true;

		// The banner counted when the account connected, maybe before these
		// were sent: it says so too once the flow is cancelled
		if (flow.status === 'held') waitingTransactions.refresh();

		return flow.run();
	}

	/** Retry the failed flow from its failed step */
	async retry(): Promise<void> {
		await this.#flow?.retry();
	}

	/** Start the steps of a flow on its review, or send a held one anyway */
	confirm(): void {
		this.#flow?.confirm();
	}

	/**
	 * Close the modal. A flow that is still running is stopped, not just
	 * hidden: no further step prompts the wallet after the user closes it. (A
	 * transaction already sent can't be recalled.) That includes a flow
	 * waiting on a Safe proposal, which stays in the Safe to execute once
	 * signed. A finished flow, success or error, is only hidden.
	 */
	close(): void {
		this.isOpen = false;
		const status = this.#flow?.status;
		if (this.#flow && status !== 'success' && status !== 'error') this.#forget();
	}

	/** Close the modal and let go of the flow */
	dismiss(): void {
		this.isOpen = false;
		this.#forget();
	}

	#forget() {
		this.#flow?.stop();
		this.#starts++;
		this.#flow = null;
		this.review = undefined;
		this.successMessage = undefined;
		this.backLink = undefined;
		this.successLink = undefined;
	}
}

/**
 * The app's one flow context: set by `AppShell`, taken by whatever it renders
 * (`const flowContext = getFlowContext()`, while the component initialises)
 */
export const [getFlowContext, setFlowContext] = createContext<FlowContext>();

// The flow on screen: the one `Web3Flow` the modal shows, with what the app
// shows around it (a summary to confirm, the success message, where its
// buttons lead), and the rule that there is one at a time. What a flow does
// once made is the web3state layer's (`web3state/web3Flow.svelte.ts`), which
// is told here, once, what every flow of the app shares: who signs, on which
// chain, how a Safe is followed, how the account's waiting transactions are
// counted and how a failure is said.

import { CHAIN_CONFIG } from '#lib/internals/web3/env.js';
import {
	wagmiConfig,
	isSafeAccount,
	readWaitingTransactionCount,
	noteMinedTransaction
} from '#lib/internals/web3/index.js';
import { configure, Web3Flow } from '#lib/web3state/index.js';
import { wallet } from '../account/wallet.svelte.js';
import { waitingTransactions } from '../account/waitingTransactions.svelte.js';
import type {
	TxFlowDefinition,
	TxFlowLink,
	TxRequest,
	TxReviewItem
} from '#lib/internals/flows/types.js';
import { flowTitle } from '#lib/internals/flows/defineFlow.js';
import { isSimulationRevert } from '#lib/internals/flows/write.js';
import { describeTxError } from '#lib/internals/flows/errors.js';
import { describeFlowStartError } from '#lib/internals/flows/startError.js';
import { safeDeferral } from '#lib/internals/flows/safeDeferral.js';

configure({
	flows: {
		wagmi: wagmiConfig,
		signer: {
			account: () => wallet.address,
			chainId: () => wallet.chainId,
			onChange: (changed) => wallet.onContextChange(changed)
		},
		chain: CHAIN_CONFIG,
		describe: describeTxError,
		describeStart: describeFlowStartError,
		// Whether the signer is a Safe is read from the chain, for the flow's
		// account, as it is built: a Safe's wallet answers with a proposal
		deferralFor: async (account) =>
			(await isSafeAccount(account)) ? safeDeferral(account) : undefined,
		waiting: {
			// Called as a property, so a test's replacement of the reader is the one called
			count: (account) => readWaitingTransactionCount(account),
			// A node a block behind must not count a mined transaction as still waiting
			mined: (account, hash) => noteMinedTransaction(account, hash)
		},
		simulationReverted: isSimulationRevert
	}
});

class TxContext {
	#flow = $state.raw<Web3Flow | null>(null);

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
	backLink = $state.raw<TxFlowLink>();
	successLink = $state.raw<TxFlowLink>();

	constructor() {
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
	 * Start the flow `definition` gives for `request`. `options` is what a
	 * caller can attach to it:
	 * - `onSuccess` runs once, when the flow completes. That includes a
	 *   completion through retry(), after startFlow has already returned false,
	 *   so a form reset belongs here rather than after `await startFlow(…)`. It
	 *   also runs after the page that started the flow has been left, since the
	 *   modal outlives it. `refreshed` settles once the reads that follow the
	 *   flow have, for a callback that needs the new figures.
	 * - `review` is a summary to confirm before step 1. The modal shows it with
	 *   Confirm and Cancel, and nothing is sent until Confirm.
	 *
	 * Resolves whether this flow completed in its first run (its own, not
	 * whichever one is on screen by then). Rejects when its steps can't be
	 * built, with nothing on screen.
	 */
	async startFlow<T extends TxRequest>(
		request: T,
		definition: TxFlowDefinition<T>,
		options: {
			onSuccess?: (refreshed: Promise<void>) => unknown;
			review?: TxReviewItem[];
		} = {}
	): Promise<boolean> {
		const start = ++this.#starts;

		const flow = new Web3Flow({
			label: flowTitle(definition, request),
			account: request.account,
			steps: () => definition.getSteps(request),
			invalidates: definition.invalidates ?? [],
			review: options.review !== undefined,
			onSuccess: options.onSuccess
		});
		await flow.build();
		if (this.#starts !== start) {
			flow.stop();
			return false;
		}

		// A flow held or still on its review is replaced, not confirmed, and
		// one still running is no longer followed
		this.#flow?.stop();
		this.#flow = flow;
		this.review = options.review;
		this.successMessage = definition.getSuccessMessage(request);
		this.backLink = definition.getBackLink?.(request);
		this.successLink = definition.getSuccessLink?.(request);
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

export const txContext = new TxContext();

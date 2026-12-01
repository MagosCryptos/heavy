// Transaction flow context state object using Svelte 5 runes

import { CHAIN_CONFIG } from '#lib/internals/web3/env.js';
import {
	wagmiConfig,
	isSafeAccount,
	readWaitingTransactionCount,
	noteMinedTransaction
} from '#lib/internals/web3/index.js';
import { wallet, waitingTransactions } from '#lib/state/index.js';
import type { Address } from '#lib/types/index.js';
import type {
	TxFlowState,
	TxFlowDefinition,
	TxStep,
	TxStepDefinition,
	TxRequest,
	TxReviewItem
} from './types.js';
import { isSimulationRevert } from './write.js';
import { describeTxError, QuoteMovedError } from './errors.js';
import { safeDeferral } from './safeDeferral.js';
import { chainMoved, drop, everyBlock, invalidate, Web3Transaction } from '#lib/web3state/index.js';
import { flowTitle } from './defineFlow.js';

/**
 * A step of a flow: its transaction, which holds where it stands
 * (`Web3Transaction`), and what the modal shows of it. The failure shown is
 * the flow's wording of what the transaction failed with.
 */
class FlowStep implements TxStep {
	readonly id: string;
	readonly label: string;
	readonly quoteBound: boolean;
	readonly transaction: Web3Transaction;
	error = $state<TxStep['error']>();

	constructor(def: TxStepDefinition, transaction: Web3Transaction) {
		this.id = def.id;
		this.label = def.label;
		this.quoteBound = def.quoteBound === true;
		this.transaction = transaction;
	}

	get status() {
		return this.transaction.status;
	}

	// A Safe's wallet hands back a proposal in place of a transaction's hash,
	// resolved to the hash once the multisig transaction executes
	get txHash() {
		return this.transaction.hash ?? undefined;
	}

	get safeTxHash() {
		return this.transaction.id ?? undefined;
	}

	get unmined() {
		return this.transaction.unmined;
	}
}

// Svelte 5 runes-based transaction context state object
class TxContext {
	// Current flow state
	#flow = $state<TxFlowState | null>(null);

	// The steps of the active flow, kept so a failed step can be retried
	#steps: FlowStep[] = [];

	// The active flow's success callback, kept for the same reason
	#onSuccess: ((refreshed: Promise<void>) => unknown) | undefined;

	// The signer the active flow was built for. Every request names the account
	// its arguments were prepared for (an open passes `owner: request.account`),
	// but a write that omits `account` is signed by whatever wallet is connected
	// when it runs. Pinning it here lets a step refuse to execute under a
	// different signer instead of mixing one account's funds with another's
	// parameters.
	#signer: Address | null = null;

	// Identifies the current executeSteps run. Flow-object identity alone can't
	// express "this flow is still on screen but its loop must stop", which is
	// exactly what a mid-flight wallet change needs.
	#runEpoch = 0;

	// Identifies the current startFlow preparation. Building steps is async —
	// allowance reads, hint lookups, DEX quotes — and there is no flow object to
	// key off yet, so #runEpoch can't cover it. Without this, a slow preparation
	// installs its flow over whatever started in the meantime.
	#prepEpoch = 0;

	// The transaction the current run is seeing through. Stopping it ends its
	// Safe poll: every other await in a run ends on its own, but the poll
	// waits for co-signers with no timeout, so a run superseded during it
	// would otherwise keep polling until the page closed.
	#running: Web3Transaction | null = null;

	// Settles a flow held or waiting on its review: true on Confirm (or Send
	// anyway), false when it is dismissed or replaced before that, or when the
	// transactions it was held behind land
	#resolveGate: ((confirmed: boolean) => void) | null = null;

	// Modal visibility
	isOpen = $state(false);

	constructor() {
		// Abandon an in-flight flow the moment the signer or network changes,
		// for the app's lifetime (the context is a singleton)
		wallet.onContextChange(() => this.#onWalletContextChange());
	}

	/**
	 * True once this run has been superseded — the flow was dismissed or
	 * replaced, or a newer run (retry, or a cancellation) claimed the epoch.
	 */
	#isStale(flow: TxFlowState, epoch: number): boolean {
		return this.#flow !== flow || this.#runEpoch !== epoch;
	}

	/** Detach the running loop, if any, and stop following its transaction */
	#stopRun() {
		this.#runEpoch++;
		this.#running?.stop();
		this.#running = null;
		this.#settleGate(false);
	}

	#settleGate(confirmed: boolean) {
		const settle = this.#resolveGate;
		this.#resolveGate = null;
		settle?.(confirmed);
	}

	// Derived getters
	flow = $derived(this.#flow);
	currentStep = $derived(
		this.#flow && this.#flow.currentStepIndex >= 0
			? this.#flow.steps[this.#flow.currentStepIndex]
			: null
	);
	isComplete = $derived(this.#flow?.status === 'success');
	hasError = $derived(this.#flow?.status === 'error');

	/**
	 * The current step is a Safe proposal waiting for its co-signers, which can
	 * take days. The modal can be closed then: the proposal stays in the Safe.
	 */
	isSafeQueued = $derived(
		this.#flow?.status === 'pending' && !!this.currentStep?.safeTxHash && !this.currentStep.txHash
	);

	/** Showing the flow's summary, waiting for Confirm before step 1 */
	isReview = $derived(this.#flow?.status === 'review');

	/**
	 * Held before step 1: the account has transactions waiting to be mined,
	 * and a new one would queue behind them
	 */
	isHeld = $derived(this.#flow?.status === 'held');

	/**
	 * The wallet has been asked, or what it sent isn't mined yet, a step whose
	 * receipt wait failed included. Leaving the page now loses track of it: the
	 * app keeps no record of what it sent. A Safe proposal waiting for its
	 * co-signers is kept by the Safe.
	 */
	inFlight = $derived(
		(this.#flow?.status === 'pending' && !this.isSafeQueued) ||
			(this.#flow?.status === 'error' && this.currentStep?.unmined === true)
	);

	/**
	 * The current step's transaction has been sent and is waiting to be mined.
	 * Until then a running flow is waiting on the wallet.
	 */
	isMining = $derived(this.#flow?.status === 'pending' && !!this.currentStep?.txHash);

	/**
	 * Start a new transaction flow. `options` is what a caller can attach to it:
	 * - `onSuccess` runs once, when the flow completes. That includes a
	 *   completion through retry(), after startFlow has already returned false,
	 *   so a form reset belongs here rather than after `await startFlow(…)`. It
	 *   also runs after the page that started the flow has been left, since the
	 *   modal outlives it. Reading again what the transaction changed is not its
	 *   job: the flow's `invalidates` names the kinds of data it changes, and
	 *   whatever holds them has registered a refresh (web3state/invalidation.ts).
	 *   `refreshed` settles once those refreshes have, for a callback that needs
	 *   the new figures, such as a form re-seeded from them.
	 * - `review` is a summary to confirm before step 1. The modal shows it with
	 *   Confirm and Cancel, and nothing is sent until Confirm. For figures the
	 *   user should see once more as they will be signed: a quoted debt, a price
	 *   impact.
	 */
	async startFlow<T extends TxRequest>(
		request: T,
		definition: TxFlowDefinition<T>,
		options: {
			onSuccess?: (refreshed: Promise<void>) => unknown;
			review?: TxReviewItem[];
		} = {}
	): Promise<boolean> {
		// Claim this preparation. Anything that started building before now is
		// superseded and must not install its flow: the modal is not open yet, so
		// nothing stops the user from navigating to another form and submitting
		// there while the first build is still reading the chain. If the slower
		// build won the race it would replace the newer flow, bump the run epoch —
		// stranding the newer loop after it may already have submitted, with its
		// hash on a flow object no longer on screen — and then prompt the wallet
		// for the transaction the user walked away from.
		const prepEpoch = ++this.#prepEpoch;

		// Pin the signer these steps are being built for. executeSteps refuses
		// to run a step under any other account (see assertExecutionContext).
		this.#signer = request.account;

		// Build the steps, and read from the chain whether the account is a
		// Safe: that decides whether the wallet's answer is a transaction hash
		// or a Safe proposal. It's read for this request's account, once, and a
		// failed read rejects here, before anything is sent. And count the
		// account's transactions still waiting to be mined, which this one
		// would queue behind (a failed count holds nothing back).
		// What the steps are built from is read now, not answered by what a
		// page read earlier in the block
		chainMoved();
		const [stepDefs, viaSafe, waiting] = await Promise.all([
			definition.getSteps(request),
			isSafeAccount(request.account),
			countWaiting(request.account)
		]);
		if (this.#prepEpoch !== prepEpoch) return false;

		// Each step is a transaction of its own, which reads again what it
		// changed once it is mined: what the flow names, unless the step says
		// otherwise (an approval changes nothing a value names). A Safe's
		// answer is a proposal, followed to the transaction that executes it
		const deferral = viaSafe ? safeDeferral(request.account) : undefined;
		const steps = stepDefs.map(
			(def) =>
				new FlowStep(
					def,
					new Web3Transaction({
						wagmi: wagmiConfig,
						send: async () => {
							// Nothing has been sent for this step yet, so this is the
							// last point at which refusing costs nothing. Everything
							// about the step (the owner it names, the collateral it
							// spends, the addresses it targets) was decided for one
							// account on one chain, and neither is re-checked by the
							// write itself.
							this.#assertExecutionContext();
							return def.execute();
						},
						invalidates: def.invalidates ?? definition.invalidates ?? [],
						deferral,
						// Its nonce is spent, reverted, replaced or not: a node a block
						// behind must not count it as still waiting. A Safe's is an owner's.
						onMined: (receipt) => {
							if (!viaSafe) noteMinedTransaction(receipt.from, receipt.transactionHash);
						}
					})
				)
		);

		// A newer preparation may have run between the last await and here, and
		// it pinned its own signer. Re-pin ours now that this one has won.
		this.#signer = request.account;

		// A flow held or still waiting on its review is replaced, not confirmed,
		// and one still running is no longer followed
		this.#stopRun();

		// Initialize flow state
		const firstStatus = options.review ? 'review' : 'idle';
		this.#flow = {
			title: flowTitle(definition, request),
			steps,
			currentStepIndex: 0,
			status: waiting > 0 ? 'held' : firstStatus,
			waiting: waiting > 0 ? waiting : undefined,
			viaSafe,
			safe: viaSafe ? request.account : undefined,
			review: options.review,
			successMessage: definition.getSuccessMessage(request),
			backLink: definition.getBackLink?.(request),
			successLink: definition.getSuccessLink?.(request)
		};
		const flow = this.#flow;

		this.isOpen = true;
		this.#steps = steps;
		this.#onSuccess = options.onSuccess;

		if (flow.status === 'held') {
			// The banner counted when the account connected, maybe before these
			// were sent: it says so too once the flow is cancelled
			waitingTransactions.refresh();
			const sendAnyway = await this.#holdBehindWaiting(flow, request.account);
			if (!sendAnyway || this.#flow !== flow) return false;
			flow.status = firstStatus;
		}

		if (options.review) {
			const confirmed = await new Promise<boolean>((settle) => (this.#resolveGate = settle));
			if (!confirmed || this.#flow !== flow) return false;
		}

		// Execute steps sequentially
		await this.#executeSteps(steps, 0);

		// Report the outcome of this first run, read off this run's own flow:
		// the state object may hold a newer one by now. A failed flow does not throw —
		// it settles into `status: 'error'` — and it can still complete later
		// through retry(), so a caller that refreshes state or clears a form
		// passes `onSuccess` instead of branching on this.
		return flow.status === 'success';
	}

	/**
	 * Hold a flow while transactions the account sent earlier wait to be mined.
	 * Sending now would queue behind them, and if one of them is this same
	 * action, both would go through. Resolves true when the user sends anyway;
	 * false when the flow is dismissed or replaced, or when they land: its
	 * steps were built from the state before them, so it ends there, to be
	 * started again from what they changed.
	 */
	async #holdBehindWaiting(flow: TxFlowState, account: Address): Promise<boolean> {
		// Once a block: their landing can't show sooner
		const stopRechecking = everyBlock(() => void this.#recheckWaiting(flow, account));
		try {
			return await new Promise<boolean>((settle) => (this.#resolveGate = settle));
		} finally {
			stopRechecking();
		}
	}

	async #recheckWaiting(flow: TxFlowState, account: Address) {
		// A failed count proves nothing either way: keep holding until one lands
		let waiting: number | null = null;
		try {
			waiting = await readWaitingTransactionCount(account);
		} catch {
			// Held still
		}
		// Settled meanwhile (sent anyway, dismissed): the hold is over
		if (this.#flow !== flow || flow.status !== 'held' || !this.#resolveGate) return;
		if (waiting === null) return;
		if (waiting > 0) {
			flow.waiting = waiting;
			return;
		}

		flow.status = 'error';
		flow.needsRestart = true;
		flow.error =
			'The transaction this one was waiting behind has been mined. Start again, so this one is built from what it changed.';
		// What they changed is out of date wherever it is shown, the form behind
		// the modal included, and the app can't tell what that was: everything
		void invalidate();
		this.#settleGate(false);
	}

	/**
	 * Execute steps in sequence, starting from the given index.
	 *
	 * The loop only ever mutates the run it was started for: after every await
	 * it re-checks both that this.#flow is the same object and that its epoch is
	 * still current, so a suspended loop (wallet prompt open, receipt pending)
	 * cannot hijack a newer flow started after a dismiss, retry() cannot race
	 * startFlow, and a wallet change can stop it without discarding the flow
	 * the modal is displaying.
	 */
	async #executeSteps(steps: FlowStep[], startIndex: number) {
		const flow = this.#flow;
		if (!flow) return;
		const onSuccess = this.#onSuccess;

		// Claim this run. Bumping the epoch detaches any loop already running,
		// and lets onWalletContextChange stop this one without nulling #flow —
		// the flow object has to survive so the modal can show why it stopped.
		this.#stopRun();
		const epoch = this.#runEpoch;

		flow.status = 'pending';
		flow.needsRestart = false;

		// Each transaction has had its reads follow as it was mined, however
		// the run ends: failed at a later step, or closed while a receipt was
		// on its way. The callback is handed those of the last one
		if (await this.#runSteps(flow, epoch, steps, startIndex)) {
			runSuccessCallback(onSuccess, steps.at(-1)?.transaction.refreshed ?? Promise.resolve());
		}
	}

	/**
	 * The loop of `#executeSteps`: each step's transaction seen through in
	 * turn (`Web3Transaction.run`, which picks up what an earlier run sent,
	 * and never sends a step twice). True when every step succeeded and the
	 * run is still current.
	 */
	async #runSteps(
		flow: TxFlowState,
		epoch: number,
		steps: FlowStep[],
		startIndex: number
	): Promise<boolean> {
		for (const [i, step] of steps.entries()) {
			if (i < startIndex) continue;
			if (this.#isStale(flow, epoch)) return false; // Cancelled, replaced, or wallet changed

			flow.currentStepIndex = i;
			this.#running = step.transaction;

			try {
				// Stopped: this run was replaced or stopped at an await, and
				// must touch nothing more
				if ((await step.transaction.run()) === 'stopped') return false;
			} catch (e) {
				if (this.#isStale(flow, epoch)) return false;

				// A viem error's message carries the calldata and the whole
				// contract call; show one readable sentence instead
				let message = describeTxError(e);

				// A step built from a quote reverting in its simulation means the
				// terms no longer hold. Sending the same ones again would revert
				// the same way, so say it must be started again.
				const needsRestart =
					e instanceof QuoteMovedError || (step.quoteBound && isSimulationRevert(e));
				if (needsRestart) {
					message +=
						' This step was built from a quote taken when you started. Start again for a fresh one.';
					// The form behind the modal still holds that quote, which would
					// be sent again: drop it, and take a fresh one while the error shows
					drop(['quotes']);
				}

				step.error = { name: e instanceof Error ? e.name : 'Error', message };

				// Mark flow as error
				flow.status = 'error';
				flow.error = message;
				flow.needsRestart = needsRestart;
				return false;
			}
		}

		// All steps completed successfully
		if (this.#isStale(flow, epoch)) return false;
		flow.status = 'success';
		return true;
	}

	/**
	 * Refuse to submit unless the wallet is still the one the flow was built
	 * for, on the chain the app is configured for.
	 *
	 * A write that omits `account` is signed by whichever wallet is connected
	 * at the time, so each passes it. The chain is pinned by `sendChecked`
	 * (wagmi passes viem `chain: null` when `chainId` is omitted, which
	 * disables viem's chain assertion outright). Both are defence in depth;
	 * this check exists to fail with an explanation before the wallet ever
	 * prompts.
	 */
	#assertExecutionContext() {
		if (wallet.chainId !== undefined && wallet.chainId !== CHAIN_CONFIG.id) {
			throw new Error(`Wrong network: switch the wallet to ${CHAIN_CONFIG.name} to continue.`);
		}

		const connected = wallet.address?.toLowerCase();
		if (!connected) {
			throw new Error('Wallet disconnected — reconnect to continue.');
		}
		if (this.#signer && connected !== this.#signer.toLowerCase()) {
			throw new Error(
				'Account changed since this transaction was prepared. Dismiss and start again from the new account.'
			);
		}
	}

	/**
	 * Abandon an in-flight flow when the signer or network changes underneath
	 * it. The step guard already refuses to submit, but that only speaks at the
	 * next step boundary; this surfaces the reason immediately rather than
	 * leaving a modal that appears to still be working.
	 */
	#onWalletContextChange() {
		const flow = this.#flow;
		if (!flow || flow.status === 'success' || flow.status === 'error') return;

		// Nothing has been sent, and the summary, or the transactions the flow
		// is held behind, are the old account's
		if (flow.status === 'review' || flow.status === 'held') {
			this.dismiss();
			return;
		}

		// Detach the running loop first, so it cannot overwrite this error with
		// a success when its pending await settles.
		this.#stopRun();

		const message =
			'Account or network changed while this transaction was in progress. It was stopped — any transaction already submitted will still complete on-chain.';
		// A step sent and not mined yet may still be waiting (`unmined`):
		// leaving then asks first, as it does after a failed wait for the
		// receipt (a Safe keeps its own)
		const step = this.#steps[flow.currentStepIndex];
		if (step) {
			step.transaction.stop(new Error(message));
			step.error = { name: 'ContextChanged', message };
		}
		flow.status = 'error';
		flow.error = message;
	}

	/**
	 * Retry the failed flow from its failed step. Steps that already
	 * succeeded are not re-executed; a step that failed while confirming
	 * re-waits for its already-submitted transaction.
	 */
	async retry() {
		if (!this.#flow || this.#flow.status !== 'error') return;
		// Its terms are spent: a retry would send them again
		if (this.#flow.needsRestart) return;

		const resumeIndex = this.#flow.currentStepIndex;
		const step = this.#steps[resumeIndex];
		if (!step) return;

		// Clear the failure. The step's transaction keeps what it sent, so a
		// confirming-stage failure resumes the receipt wait instead of
		// re-submitting
		this.#flow.error = undefined;
		step.error = undefined;

		await this.#executeSteps(this.#steps, resumeIndex);
	}

	/**
	 * Start the steps of a flow waiting on its review, or send a held one
	 * anyway (on to its review, when it has one)
	 */
	confirm() {
		const status = this.#flow?.status;
		if (status === 'review' || status === 'held') this.#settleGate(true);
	}

	/**
	 * Close the transaction modal.
	 *
	 * A flow that is still running is cancelled, not just hidden: the
	 * executeSteps loop bails at its next `this.#flow` guard, so no further
	 * step prompts the wallet after the user dismisses the modal. (A
	 * transaction already submitted on-chain can't be recalled, but no new one
	 * is sent.) That includes a flow waiting on a Safe proposal: its poll
	 * stops, and the proposal stays in the Safe to execute once signed. A
	 * finished flow — success or error — has no loop running, so this just
	 * hides it.
	 */
	close() {
		this.isOpen = false;
		if (this.#flow && this.#flow.status !== 'success' && this.#flow.status !== 'error') {
			this.#forget();
		}
	}

	/**
	 * Dismiss and reset the flow
	 */
	dismiss() {
		this.isOpen = false;
		this.#forget();
	}

	/** Stop the run, and let go of the flow and what was kept for it */
	#forget() {
		this.#stopRun();
		this.#prepEpoch++;
		this.#flow = null;
		this.#steps = [];
		this.#onSuccess = undefined;
		this.#signer = null;
	}
}

/**
 * The account's transactions waiting to be mined. 0 when they can't be
 * counted: the count is a warning, and a failed one holds nothing back.
 */
async function countWaiting(account: Address): Promise<number> {
	try {
		return await readWaitingTransactionCount(account);
	} catch (e) {
		console.warn('Could not check for transactions waiting to be mined:', e);
		return 0;
	}
}

/**
 * Run a flow's success callback without letting it affect the flow: the
 * transaction has landed, and a refresh that throws must not turn that into
 * an error on screen.
 */
function runSuccessCallback(
	onSuccess: ((refreshed: Promise<void>) => unknown) | undefined,
	refreshed: Promise<void>
) {
	if (!onSuccess) return;
	try {
		const result = onSuccess(refreshed);
		if (result instanceof Promise) {
			result.catch((e) => console.error('Flow success callback failed:', e));
		}
	} catch (e) {
		console.error('Flow success callback failed:', e);
	}
}

// Export singleton instance
export const txContext = new TxContext();

// Transaction flow context state object using Svelte 5 runes

import { CHAIN_CONFIG } from '#lib/internals/web3/env.js';
import { getTransactionReceipt } from '@wagmi/core';
import {
	wagmiConfig,
	waitForSafeTransaction,
	isSafeAccount,
	readWaitingTransactionCount,
	noteMinedTransaction
} from '#lib/internals/web3/index.js';
import { wallet, waitingTransactions } from '#lib/state/index.js';
import type { Address, DataTag } from '#lib/types/index.js';
import type {
	TxFlowState,
	TxFlowDefinition,
	TxStep,
	TxStepStatus,
	TxStepDefinition,
	TxRequest,
	TxReviewItem
} from './types.js';
import { isSimulationRevert, noteMinedBlock } from './write.js';
import { describeTxError, QuoteMovedError } from './errors.js';
import { awaitMined, isReceiptWaitFailure, judgeReplacement } from './mining.js';
import { reconcileStoredHash, judgeSafeExecution } from './stepResume.js';
import { chainMoved, drop, everyBlock, invalidate } from '#lib/query/index.js';
import { flowTitle } from './defineFlow.js';

// Svelte 5 runes-based transaction context state object
class TxContext {
	// Current flow state
	#flow = $state<TxFlowState | null>(null);

	// Step definitions of the active flow, kept so a failed step can be retried
	#stepDefs: TxStepDefinition[] = [];

	// The active flow's success callback, kept for the same reason
	#onSuccess: ((refreshed: Promise<void>) => unknown) | undefined;

	// The kinds of data the active flow changes, read again when it succeeds
	#invalidates: readonly DataTag[] = [];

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

	// Cancels the current run's Safe poll. Every other await in a run ends on
	// its own, but the poll waits for co-signers with no timeout, so a run
	// superseded during it would otherwise keep polling until the page closed.
	#runAbort: AbortController | null = null;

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

	/** Detach the running loop, if any, and stop its Safe poll */
	#stopRun() {
		this.#runEpoch++;
		this.#runAbort?.abort();
		this.#runAbort = null;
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
	 *   whatever holds them has registered a refresh (query/invalidation.ts).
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

		const activeSteps: { def: TxStepDefinition; step: TxStep }[] = stepDefs.map((def) => ({
			def,
			step: { id: def.id, label: def.label, status: 'idle' }
		}));

		// A newer preparation may have run between the last await and here, and
		// it pinned its own signer. Re-pin ours now that this one has won.
		this.#signer = request.account;

		// A flow held or still waiting on its review is replaced, not confirmed
		this.#settleGate(false);

		// Initialize flow state
		const firstStatus = options.review ? 'review' : 'idle';
		this.#flow = {
			title: flowTitle(definition, request),
			steps: activeSteps.map((s) => s.step),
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
		this.#stepDefs = activeSteps.map((s) => s.def);
		this.#onSuccess = options.onSuccess;
		this.#invalidates = definition.invalidates ?? [];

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
		await this.#executeSteps(this.#stepDefs, 0);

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
	async #executeSteps(stepDefs: TxStepDefinition[], startIndex: number) {
		const flow = this.#flow;
		if (!flow) return;
		const onSuccess = this.#onSuccess;
		const invalidates = this.#invalidates;

		// Claim this run. Bumping the epoch detaches any loop already running,
		// and lets onWalletContextChange stop this one without nulling #flow —
		// the flow object has to survive so the modal can show why it stopped.
		this.#stopRun();
		const epoch = this.#runEpoch;
		const abort = new AbortController();
		this.#runAbort = abort;

		flow.status = 'pending';
		flow.needsRestart = false;

		// Whether a step of this run mined. What the flow names has changed
		// then, however the run ends: failed at a later step, or closed while
		// a receipt was on its way
		const run = { mined: false };
		if (await this.#runSteps(flow, epoch, abort, stepDefs, startIndex, run)) {
			runSuccessCallback(onSuccess, invalidate(invalidates));
		} else if (run.mined) {
			void invalidate(invalidates);
		}
	}

	/** The loop of `#executeSteps`. True when every step succeeded and the run is still current */
	async #runSteps(
		flow: TxFlowState,
		epoch: number,
		abort: AbortController,
		stepDefs: TxStepDefinition[],
		startIndex: number,
		run: { mined: boolean }
	): Promise<boolean> {
		for (const [i, def] of stepDefs.entries()) {
			if (i < startIndex) continue;
			if (this.#isStale(flow, epoch)) return false; // Cancelled, replaced, or wallet changed

			flow.currentStepIndex = i;

			try {
				if ((await this.#runStep(flow, epoch, abort, i, def, run)) === 'superseded') return false;
			} catch (e) {
				if (this.#isStale(flow, epoch)) return false;

				// A viem error's message carries the calldata and the whole
				// contract call; show one readable sentence instead
				let message = describeTxError(e);

				// A step built from a quote reverting in its simulation means the
				// terms no longer hold. Sending the same ones again would revert
				// the same way, so say it must be started again.
				const needsRestart =
					e instanceof QuoteMovedError || (def.quoteBound === true && isSimulationRevert(e));
				if (needsRestart) {
					message +=
						' This step was built from a quote taken when you started. Start again for a fresh one.';
					// The form behind the modal still holds that quote, which would
					// be sent again: drop it, and take a fresh one while the error shows
					drop(['quotes']);
				}

				// Mark step as error. Its transaction may still be waiting to be
				// mined when the wait for it failed; a Safe keeps its own.
				this.#updateStep(i, {
					status: 'error',
					error: {
						name: e instanceof Error ? e.name : 'Error',
						message
					},
					unmined: !flow.viaSafe && isReceiptWaitFailure(e)
				});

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
	 * Take one step to success: pick up what an earlier run left behind,
	 * otherwise submit it, then see it through to a mined, successful
	 * transaction. 'superseded' means this run was replaced or stopped at an
	 * await and must touch nothing more; a failure throws, for the loop to
	 * record.
	 */
	async #runStep(
		flow: TxFlowState,
		epoch: number,
		abort: AbortController,
		i: number,
		def: TxStepDefinition,
		run: { mined: boolean }
	): Promise<'done' | 'superseded'> {
		// What an earlier run stored, as it was before this one touched it
		const existingHash = flow.steps[i]?.txHash;
		const existingSafeTxHash = flow.steps[i]?.safeTxHash;

		const resumed = await this.#resumeStep(flow, epoch, i, existingHash, existingSafeTxHash);
		// Mined in an earlier run, which lost track of it
		if (resumed === 'done') run.mined = true;
		if (resumed === 'superseded' || resumed === 'done') return resumed;
		let { txHash, safeTxHash } = resumed;

		if (txHash === null && safeTxHash === null) {
			const submitted = await this.#submitStep(flow, epoch, def, i);
			if (submitted === 'superseded') return submitted;
			({ txHash, safeTxHash } = submitted);
		}

		// Resolve a Safe proposal to its mined hash before the receipt
		// wait. Gated on !txHash (not flow.viaSafe) so a resolved Safe
		// retry doesn't re-poll an already-mined hash into a 404 loop.
		// Every abort comes with an epoch bump, so the rejection lands
		// in the catch of the loop as a stale run.
		if (!txHash && safeTxHash) {
			const mined = await waitForSafeTransaction(safeTxHash, abort.signal);
			if (this.#isStale(flow, epoch)) return 'superseded';
			txHash = mined;
			this.#updateStep(i, { txHash: mined });
		}

		if (!txHash) {
			// Unreachable: the submit or the Safe resolution set txHash.
			// Guard defensively for type narrowing.
			throw new Error('Transaction hash unavailable');
		}

		// A mined revert has to be checked for explicitly (see awaitMined).
		// Throwing routes it through the same catch as a submit failure, and
		// retry() then sees the mined-reverted receipt on the stored hash and
		// rebuilds the step instead of re-waiting.
		const { receipt, replacement } = await awaitMined(txHash);
		// Before the staleness check: closing the modal stops the run, not
		// the transaction
		if (receipt.status === 'success') run.mined = true;
		if (this.#isStale(flow, epoch)) return 'superseded';

		// Its nonce is spent, reverted, replaced or not: a node a block behind
		// must not count it as still waiting. A Safe's is an owner's.
		if (!flow.viaSafe) noteMinedTransaction(receipt.from, receipt.transactionHash);

		// Mined either way, so gas was spent: the balance in the top bar
		// is out of date
		void wallet.refreshEthBalance();

		if (replacement !== null) {
			const verdict = judgeReplacement(replacement);
			if (verdict.kind === 'abandon') {
				// Clear the stored hash so retry() rebuilds and resubmits
				// rather than waiting on a transaction that will never do
				// this step's work.
				this.#updateStepOn(flow, i, { txHash: undefined, safeTxHash: undefined });
				throw new Error(verdict.message);
			}

			// Follow the repriced transaction from here on
			this.#updateStepOn(flow, i, { txHash: verdict.hash });
		}

		if (receipt.status !== 'success') {
			throw new Error('Transaction reverted on-chain');
		}

		// The proposal this step resolved: this run's, or the stored one
		// when a retry re-waits an already-resolved hash
		const proposal = safeTxHash ?? existingSafeTxHash;
		if (proposal && flow.safe) {
			const problem = judgeSafeExecution(receipt.logs, flow.safe, proposal);
			if (problem) {
				this.#updateStepOn(flow, i, problem.forget);
				throw new Error(problem.message);
			}
		}

		// The next step is simulated before it is sent, and must see the
		// state this one left behind (an approval, typically)
		noteMinedBlock(receipt.blockNumber);

		// Mark step as success
		this.#updateStepStatus(i, 'success');
		return 'done';
	}

	/**
	 * A step keeps its hashes once submitted. On a re-run, check what happened
	 * to that transaction before deciding (see reconcileStoredHash): a mined
	 * success completes the step, a mined revert can never succeed again
	 * (rebuild and resubmit), and a still-pending transaction must be
	 * re-waited — never resubmitted, or a second transaction could
	 * double-spend when the first mines. An unresolved Safe proposal is
	 * resolved, never proposed again.
	 */
	async #resumeStep(
		flow: TxFlowState,
		epoch: number,
		i: number,
		existingHash: `0x${string}` | undefined,
		existingSafeTxHash: `0x${string}` | undefined
	): Promise<
		'done' | 'superseded' | { txHash: `0x${string}` | null; safeTxHash: `0x${string}` | null }
	> {
		let receipt: Awaited<ReturnType<typeof getTransactionReceipt>> | null = null;
		if (existingHash) {
			receipt = await getTransactionReceipt(wagmiConfig, {
				hash: existingHash
			}).catch(() => null);
			if (this.#isStale(flow, epoch)) return 'superseded';
		}

		const decision = reconcileStoredHash(
			{ txHash: existingHash, safeTxHash: existingSafeTxHash },
			receipt,
			flow.safe
		);
		switch (decision.kind) {
			case 'complete':
				this.#updateStepStatus(i, 'success');
				return 'done';
			case 'resolveAgain':
				// The service named the wrong transaction: resolve the
				// proposal again rather than resubmit it
				this.#updateStep(i, { status: 'confirming', txHash: undefined });
				return { txHash: null, safeTxHash: decision.safeTxHash };
			case 'rebuild':
				this.#updateStep(i, { txHash: undefined, safeTxHash: undefined });
				return { txHash: null, safeTxHash: null };
			case 'rewait':
				this.#updateStep(i, { status: 'confirming', txHash: decision.txHash });
				return { txHash: decision.txHash, safeTxHash: null };
			case 'resolveProposal':
				this.#updateStep(i, { status: 'confirming', safeTxHash: decision.safeTxHash });
				return { txHash: null, safeTxHash: decision.safeTxHash };
			case 'submit':
				return { txHash: null, safeTxHash: null };
		}
	}

	/**
	 * Send a step that has never been sent. Returns the hash it came back
	 * with: a Safe's is a proposal, an account's the transaction itself.
	 */
	async #submitStep(
		flow: TxFlowState,
		epoch: number,
		def: TxStepDefinition,
		i: number
	): Promise<'superseded' | { txHash: `0x${string}` | null; safeTxHash: `0x${string}` | null }> {
		// Nothing has been submitted for this step yet, so this is the
		// last point at which refusing costs nothing. Everything about
		// the step — the owner it names, the collateral it spends, the
		// addresses it targets — was decided for one account on one
		// chain, and neither is re-checked by the write itself.
		this.#assertExecutionContext();

		// Update step status to pending
		this.#updateStepStatus(i, 'pending');

		// Execute the step, on the chain as it is now: the step before has
		// been mined since the last read, or the modal stood open a while
		chainMoved();
		const submitted = await def.execute();

		// Record the hash BEFORE the staleness check, and write it to
		// the flow this run owns rather than to whatever #flow points
		// at now. The transaction is already on its way to the chain,
		// so a wallet change that landed during the await must not
		// make the app forget about it: a dropped hash leaves the step
		// looking unsubmitted, and retry() would then send a second
		// transaction for the same action once the original signer is
		// reconnected.
		//
		// A Safe returns a safeTxHash (not a mined hash); an EOA
		// returns the real transaction hash.
		if (flow.viaSafe) {
			this.#updateStepOn(flow, i, { status: 'confirming', safeTxHash: submitted });
		} else {
			this.#updateStepOn(flow, i, { status: 'confirming', txHash: submitted });
		}

		if (this.#isStale(flow, epoch)) return 'superseded';
		return flow.viaSafe
			? { txHash: null, safeTxHash: submitted }
			: { txHash: submitted, safeTxHash: null };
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
		// A step sent and not mined yet may still be waiting: leaving then asks
		// first, as it does after a failed wait for the receipt (a Safe keeps
		// its own)
		const sent = flow.steps[flow.currentStepIndex]?.txHash !== undefined;
		this.#updateStep(flow.currentStepIndex, {
			status: 'error',
			error: { name: 'ContextChanged', message },
			unmined: !flow.viaSafe && sent
		});
		flow.status = 'error';
		flow.error = message;
	}

	/**
	 * Update a step's status
	 */
	#updateStepStatus(index: number, status: TxStepStatus) {
		const step = this.#flow?.steps[index];
		if (!this.#flow || !step) return;
		this.#flow.steps[index] = { ...step, status };
	}

	/**
	 * Update a step with partial data on the active flow
	 */
	#updateStep(index: number, update: Partial<TxStep>) {
		if (!this.#flow) return;
		this.#updateStepOn(this.#flow, index, update);
	}

	/**
	 * Update a step on a specific flow.
	 *
	 * Used where a run must record something about its OWN flow regardless of
	 * what the state object currently points at — notably a just-submitted transaction
	 * hash, which has to survive the run being superseded.
	 */
	#updateStepOn(flow: TxFlowState, index: number, update: Partial<TxStep>) {
		const step = flow.steps[index];
		if (!step) return;
		flow.steps[index] = { ...step, ...update };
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
		if (resumeIndex < 0 || resumeIndex >= this.#stepDefs.length) return;

		// Clear the failure, keeping the step's txHash so a confirming-stage
		// failure resumes the receipt wait instead of re-submitting
		this.#flow.error = undefined;
		this.#updateStep(resumeIndex, { status: 'idle', error: undefined });

		await this.#executeSteps(this.#stepDefs, resumeIndex);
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
		this.#stepDefs = [];
		this.#onSuccess = undefined;
		this.#invalidates = [];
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

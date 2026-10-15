// Transaction flow context store using Svelte 5 runes

import { getTransactionReceipt, waitForTransactionReceipt } from '@wagmi/core';
import {
	wagmiConfig,
	waitForSafeTransaction,
	isSafeAccount,
	CHAIN_CONFIG
} from '#lib/web3/index.js';
import {
	findSafeExecution,
	SAFE_EXECUTION_FAILED_MESSAGE,
	SAFE_EXECUTION_MISSING_MESSAGE
} from '#lib/web3/safeExecution.js';
import { wallet } from '#lib/stores/index.js';
import type { Address } from '#lib/types/index.js';
import type {
	TxFlowState,
	TxStep,
	TxStepStatus,
	TxStepDefinition,
	TxRequest,
	TxFlowLink,
	TxReviewItem
} from './types';
import { isSimulationRevert, noteMinedBlock } from './write';
import { describeTxError, QuoteMovedError } from './errors';

/** What viem reports through onReplaced when a pending transaction is replaced. */
type TxReplacement = { reason: string; hash: `0x${string}` };

/** What a caller can attach to a flow when it starts it. */
export interface StartFlowOptions {
	/**
	 * Runs once, when the flow completes. That includes a completion through
	 * retry(), after startFlow has already returned false, so a form reset and
	 * the refresh of whatever the transaction changed belong here rather than
	 * after `await startFlow(…)`. It also runs after the page that started the
	 * flow has been left, since the modal outlives it.
	 */
	onSuccess?: () => unknown;
	/**
	 * A summary to confirm before step 1. The modal shows it with Confirm and
	 * Cancel, and nothing is sent until Confirm. For figures the user should
	 * see once more as they will be signed: a quoted debt, a price impact.
	 */
	review?: TxReviewItem[];
}

// Svelte 5 runes-based transaction context store
class TxContextStore {
	// Current flow state
	private _flow = $state<TxFlowState | null>(null);

	// Step definitions of the active flow, kept so a failed step can be retried
	private _stepDefs: TxStepDefinition[] = [];

	// The active flow's success callback, kept for the same reason
	private _onSuccess: (() => unknown) | undefined;

	// The signer the active flow was built for. Every request names the account
	// its arguments were prepared for (an open passes `owner: request.account`),
	// but a write that omits `account` is signed by whatever wallet is connected
	// when it runs. Pinning it here lets a step refuse to execute under a
	// different signer instead of mixing one account's funds with another's
	// parameters.
	private _signer: Address | null = null;

	// Identifies the current executeSteps run. Flow-object identity alone can't
	// express "this flow is still on screen but its loop must stop", which is
	// exactly what a mid-flight wallet change needs.
	private _runEpoch = 0;

	// Identifies the current startFlow preparation. Building steps is async —
	// allowance reads, hint lookups, DEX quotes — and there is no flow object to
	// key off yet, so _runEpoch can't cover it. Without this, a slow preparation
	// installs its flow over whatever started in the meantime.
	private _prepEpoch = 0;

	// Cancels the current run's Safe poll. Every other await in a run ends on
	// its own, but the poll waits for co-signers with no timeout, so a run
	// superseded during it would otherwise keep polling until the page closed.
	private _runAbort: AbortController | null = null;

	// Settles a flow waiting on its review: true on Confirm, false when it is
	// dismissed or replaced before that
	private _settleReview: ((confirmed: boolean) => void) | null = null;

	// Modal visibility
	isOpen = $state(false);

	constructor() {
		// Abandon an in-flight flow the moment the signer or network changes,
		// for the app's lifetime (the context is a singleton)
		wallet.onContextChange(() => this.onWalletContextChange());
	}

	/**
	 * True once this run has been superseded — the flow was dismissed or
	 * replaced, or a newer run (retry, or a cancellation) claimed the epoch.
	 */
	private isStale(flow: TxFlowState, epoch: number): boolean {
		return this._flow !== flow || this._runEpoch !== epoch;
	}

	/** Detach the running loop, if any, and stop its Safe poll */
	private stopRun() {
		this._runEpoch++;
		this._runAbort?.abort();
		this._runAbort = null;
		this.settleReview(false);
	}

	private settleReview(confirmed: boolean) {
		const settle = this._settleReview;
		this._settleReview = null;
		settle?.(confirmed);
	}

	// Derived getters
	flow = $derived(this._flow);
	currentStep = $derived(
		this._flow && this._flow.currentStepIndex >= 0
			? this._flow.steps[this._flow.currentStepIndex]
			: null
	);
	isComplete = $derived(this._flow?.status === 'success');
	hasError = $derived(this._flow?.status === 'error');
	progress = $derived(this._flow ? (this._flow.currentStepIndex + 1) / this._flow.steps.length : 0);

	/**
	 * The current step is a Safe proposal waiting for its co-signers, which can
	 * take days. The modal can be closed then: the proposal stays in the Safe.
	 */
	isSafeQueued = $derived(
		this._flow?.status === 'pending' && !!this.currentStep?.safeTxHash && !this.currentStep.txHash
	);

	/** Showing the flow's summary, waiting for Confirm before step 1 */
	isReview = $derived(this._flow?.status === 'review');

	/**
	 * The current step's transaction has been sent and is waiting to be mined.
	 * Until then a running flow is waiting on the wallet.
	 */
	isMining = $derived(this._flow?.status === 'pending' && !!this.currentStep?.txHash);

	/**
	 * Start a new transaction flow
	 */
	async startFlow<T extends TxRequest>(
		request: T,
		definition: {
			title: string;
			getSteps: (request: T) => Promise<TxStepDefinition[]>;
			getSuccessMessage: (request: T) => string;
			getBackLink?: (request: T) => TxFlowLink;
			getSuccessLink?: (request: T) => TxFlowLink;
		},
		options: StartFlowOptions = {}
	): Promise<boolean> {
		// Claim this preparation. Anything that started building before now is
		// superseded and must not install its flow: the modal is not open yet, so
		// nothing stops the user from navigating to another form and submitting
		// there while the first build is still reading the chain. If the slower
		// build won the race it would replace the newer flow, bump the run epoch —
		// stranding the newer loop after it may already have submitted, with its
		// hash on a flow object no longer on screen — and then prompt the wallet
		// for the transaction the user walked away from.
		const prepEpoch = ++this._prepEpoch;

		// Pin the signer these steps are being built for. executeSteps refuses
		// to run a step under any other account (see assertExecutionContext).
		this._signer = request.account;

		// Build the steps, and read from the chain whether the account is a
		// Safe: that decides whether the wallet's answer is a transaction hash
		// or a Safe proposal. It's read for this request's account, once, and a
		// failed read rejects here, before anything is sent.
		const [stepDefs, viaSafe] = await Promise.all([
			definition.getSteps(request),
			isSafeAccount(request.account)
		]);
		if (this._prepEpoch !== prepEpoch) return false;

		// Filter out skipped steps
		const activeSteps: { def: TxStepDefinition; step: TxStep }[] = [];
		for (const def of stepDefs) {
			const shouldSkip = def.shouldSkip ? await def.shouldSkip() : false;
			if (this._prepEpoch !== prepEpoch) return false;
			if (!shouldSkip) {
				activeSteps.push({
					def,
					step: {
						id: def.id,
						label: def.label,
						status: 'idle'
					}
				});
			}
		}

		// A newer preparation may have run between the last await and here, and
		// it pinned its own signer. Re-pin ours now that this one has won.
		this._signer = request.account;

		// A flow still waiting on its review is replaced, not confirmed
		this.settleReview(false);

		// Initialize flow state
		this._flow = {
			id: request.flowId,
			title: definition.title,
			steps: activeSteps.map((s) => s.step),
			currentStepIndex: 0,
			status: options.review ? 'review' : 'idle',
			viaSafe,
			safe: viaSafe ? request.account : undefined,
			review: options.review,
			successMessage: definition.getSuccessMessage(request),
			backLink: definition.getBackLink?.(request),
			successLink: definition.getSuccessLink?.(request)
		};
		const flow = this._flow;

		this.isOpen = true;
		this._stepDefs = activeSteps.map((s) => s.def);
		this._onSuccess = options.onSuccess;

		if (options.review) {
			const confirmed = await new Promise<boolean>((settle) => (this._settleReview = settle));
			if (!confirmed || this._flow !== flow) return false;
		}

		// Execute steps sequentially
		await this.executeSteps(this._stepDefs, 0);

		// Report the outcome of this first run. A failed flow does not throw —
		// it settles into `status: 'error'` — and it can still complete later
		// through retry(), so a caller that refreshes state or clears a form
		// passes `onSuccess` instead of branching on this.
		return this.isComplete;
	}

	/**
	 * Execute steps in sequence, starting from the given index.
	 *
	 * The loop only ever mutates the run it was started for: after every await
	 * it re-checks both that this._flow is the same object and that its epoch is
	 * still current, so a suspended loop (wallet prompt open, receipt pending)
	 * cannot hijack a newer flow started after a dismiss, retry() cannot race
	 * startFlow, and a wallet change can stop it without discarding the flow
	 * the modal is displaying.
	 */
	private async executeSteps(stepDefs: TxStepDefinition[], startIndex: number) {
		const flow = this._flow;
		if (!flow) return;
		const onSuccess = this._onSuccess;

		// Claim this run. Bumping the epoch detaches any loop already running,
		// and lets onWalletContextChange stop this one without nulling _flow —
		// the flow object has to survive so the modal can show why it stopped.
		this.stopRun();
		const epoch = this._runEpoch;
		const abort = new AbortController();
		this._runAbort = abort;

		flow.status = 'pending';
		flow.needsRestart = false;

		for (let i = startIndex; i < stepDefs.length; i++) {
			if (this.isStale(flow, epoch)) return; // Cancelled, replaced, or wallet changed

			flow.currentStepIndex = i;
			const def = stepDefs[i];

			try {
				// A step keeps its txHash once submitted. On a re-run, check
				// what happened to that transaction before deciding: a mined
				// success completes the step, a mined revert can never
				// succeed again (rebuild and resubmit), and a still-pending
				// transaction must be re-waited — never resubmitted, or a
				// second transaction could double-spend when the first mines.
				// txHash always means "mined/real hash"; safeTxHash is an
				// unresolved Safe proposal (a Safe returns this from execute()).
				const existingHash = flow.steps[i]?.txHash;
				const existingSafeTxHash = flow.steps[i]?.safeTxHash;
				let txHash: `0x${string}` | null = null;
				let safeTxHash: `0x${string}` | null = null;

				if (existingHash) {
					const receipt = await getTransactionReceipt(wagmiConfig, {
						hash: existingHash
					}).catch(() => null);
					if (this.isStale(flow, epoch)) return;

					// A resolved Safe step counts only if the Safe's own event
					// says it executed (see web3/safeExecution.ts)
					const execution =
						receipt?.status === 'success' && existingSafeTxHash && flow.safe
							? findSafeExecution(receipt.logs, flow.safe, existingSafeTxHash)
							: 'success';

					if (receipt?.status === 'success' && execution === 'success') {
						this.updateStepStatus(i, 'success');
						continue;
					}
					if (execution === 'missing') {
						// The service named the wrong transaction: resolve the
						// proposal again rather than resubmit it
						safeTxHash = existingSafeTxHash ?? null;
						this.updateStep(i, { status: 'confirming', txHash: undefined });
					} else if (receipt?.status === 'reverted' || execution === 'failure') {
						this.updateStep(i, { txHash: undefined, safeTxHash: undefined });
					} else {
						txHash = existingHash;
						this.updateStep(i, { status: 'confirming', txHash });
					}
				} else if (existingSafeTxHash) {
					// A Safe proposal was submitted but not yet resolved to a mined
					// hash: resume by resolving it below — never resubmit (a second
					// proposal would double-spend once the first executes).
					safeTxHash = existingSafeTxHash;
					this.updateStep(i, { status: 'confirming', safeTxHash });
				}

				if (txHash === null && safeTxHash === null) {
					// Nothing has been submitted for this step yet, so this is the
					// last point at which refusing costs nothing. Everything about
					// the step — the owner it names, the collateral it spends, the
					// addresses it targets — was decided for one account on one
					// chain, and neither is re-checked by the write itself.
					this.assertExecutionContext();

					// Update step status to pending
					this.updateStepStatus(i, 'pending');

					// Execute the step
					const submitted = await def.execute();

					// Record the hash BEFORE the staleness check, and write it to
					// the flow this run owns rather than to whatever _flow points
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
						safeTxHash = submitted;
						this.updateStepOn(flow, i, { status: 'confirming', safeTxHash });
					} else {
						txHash = submitted;
						this.updateStepOn(flow, i, { status: 'confirming', txHash });
					}

					if (this.isStale(flow, epoch)) return;
				}

				// Resolve a Safe proposal to its mined hash before the receipt
				// wait. Gated on !txHash (not flow.viaSafe) so a resolved Safe
				// retry doesn't re-poll an already-mined hash into a 404 loop.
				// Every abort comes with an epoch bump, so the rejection lands
				// in the catch below as a stale run.
				if (!txHash && safeTxHash) {
					const mined = await waitForSafeTransaction(safeTxHash, abort.signal);
					if (this.isStale(flow, epoch)) return;
					txHash = mined;
					this.updateStep(i, { txHash: mined });
				}

				if (!txHash) {
					// Unreachable: the submit or the Safe resolution set txHash.
					// Guard defensively for type narrowing.
					throw new Error('Transaction hash unavailable');
				}

				// Wait for transaction receipt (always on a mined hash).
				//
				// viem RESOLVES with the receipt for a mined revert — it only
				// rejects on timeout or a replacement it can't follow. So the
				// status has to be checked explicitly: without this, a reverted
				// transaction advances the flow and ends in a success message.
				// Throwing here routes it through the same catch as a submit
				// failure, and retry() then sees the mined-reverted receipt on
				// the stored hash and rebuilds the step instead of re-waiting.
				//
				// It also resolves when the transaction was REPLACED, handing
				// back the replacement's receipt. A wallet "cancel" is a 0-value
				// self-transfer on the same nonce, and it succeeds — so without
				// onReplaced the flow would read a cancellation as this step
				// having succeeded and move on to the next one. onReplaced is the
				// only place that distinction is available; the receipt alone
				// cannot express it.
				let captured: TxReplacement | null = null;
				const receipt = await waitForTransactionReceipt(wagmiConfig, {
					hash: txHash,
					confirmations: 1,
					onReplaced: (r) => {
						captured = { reason: r.reason, hash: r.transaction.hash };
					}
				});
				if (this.isStale(flow, epoch)) return;

				// Mined either way, so gas was spent: the balance in the top bar
				// is out of date
				void wallet.fetchEthBalance();

				// Re-read through an annotated local: TypeScript narrows `captured`
				// to `never` after the initializer because it cannot see the
				// callback assign to it.
				const replacement: TxReplacement | null = captured;
				if (replacement !== null) {
					const { reason, hash } = replacement;

					// "repriced" is the same transaction re-sent with higher gas:
					// it still does what the step intended, so follow it. Anything
					// else ("cancelled", or a genuinely different "replaced"
					// transaction) did NOT perform this step.
					if (reason !== 'repriced') {
						// Clear the stored hash so retry() rebuilds and resubmits
						// rather than waiting on a transaction that will never do
						// this step's work.
						this.updateStepOn(flow, i, { txHash: undefined, safeTxHash: undefined });
						throw new Error(
							reason === 'cancelled'
								? 'Transaction was cancelled from your wallet.'
								: 'Transaction was replaced by a different one from your wallet.'
						);
					}

					// Follow the repriced transaction from here on
					txHash = hash;
					this.updateStepOn(flow, i, { txHash });
				}

				if (receipt.status !== 'success') {
					throw new Error('Transaction reverted on-chain');
				}

				// The proposal this step resolved: this run's, or the stored one
				// when a retry re-waits an already-resolved hash
				const proposal = safeTxHash ?? existingSafeTxHash;
				if (proposal && flow.safe) {
					const execution = findSafeExecution(receipt.logs, flow.safe, proposal);
					if (execution === 'failure') {
						// The Safe used up this proposal, so retry() builds a new one
						this.updateStepOn(flow, i, { txHash: undefined, safeTxHash: undefined });
						throw new Error(SAFE_EXECUTION_FAILED_MESSAGE);
					}
					if (execution === 'missing') {
						// Keep the proposal: retry() resolves it again, and never
						// resubmits it
						this.updateStepOn(flow, i, { txHash: undefined });
						throw new Error(SAFE_EXECUTION_MISSING_MESSAGE);
					}
				}

				// The next step is simulated before it is sent, and must see the
				// state this one left behind (an approval, typically)
				noteMinedBlock(receipt.blockNumber);

				// Mark step as success
				this.updateStepStatus(i, 'success');
			} catch (e) {
				if (this.isStale(flow, epoch)) return;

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
				}

				// Mark step as error
				this.updateStep(i, {
					status: 'error',
					error: {
						name: e instanceof Error ? e.name : 'Error',
						message
					}
				});

				// Mark flow as error
				flow.status = 'error';
				flow.error = message;
				flow.needsRestart = needsRestart;
				return;
			}
		}

		// All steps completed successfully
		if (this.isStale(flow, epoch)) return;
		flow.status = 'success';
		runSuccessCallback(onSuccess);
	}

	/**
	 * Refuse to submit unless the wallet is still the one the flow was built
	 * for, on the chain the app is configured for.
	 *
	 * Neither condition is enforced anywhere below this. A write that omits
	 * `account` is signed by whichever wallet is connected at the time, and
	 * wagmi passes viem `chain: null` when `chainId` is omitted, which disables
	 * viem's chain assertion outright — so a call built against this
	 * deployment's addresses would otherwise submit happily on another network.
	 * Writes now pass both (defence in depth); this check exists to fail with
	 * an explanation before the wallet ever prompts.
	 */
	private assertExecutionContext() {
		if (wallet.chainId !== undefined && wallet.chainId !== CHAIN_CONFIG.id) {
			throw new Error(`Wrong network: switch the wallet to ${CHAIN_CONFIG.name} to continue.`);
		}

		const connected = wallet.address?.toLowerCase();
		if (!connected) {
			throw new Error('Wallet disconnected — reconnect to continue.');
		}
		if (this._signer && connected !== this._signer.toLowerCase()) {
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
	private onWalletContextChange() {
		const flow = this._flow;
		if (!flow || flow.status === 'success' || flow.status === 'error') return;

		// Nothing has been sent, and the summary describes the old account
		if (flow.status === 'review') {
			this.dismiss();
			return;
		}

		// Detach the running loop first, so it cannot overwrite this error with
		// a success when its pending await settles.
		this.stopRun();

		const message =
			'Account or network changed while this transaction was in progress. It was stopped — any transaction already submitted will still complete on-chain.';
		this.updateStep(flow.currentStepIndex, {
			status: 'error',
			error: { name: 'ContextChanged', message }
		});
		flow.status = 'error';
		flow.error = message;
	}

	/**
	 * Update a step's status
	 */
	private updateStepStatus(index: number, status: TxStepStatus) {
		if (!this._flow || index >= this._flow.steps.length) return;
		this._flow.steps[index] = { ...this._flow.steps[index], status };
	}

	/**
	 * Update a step with partial data on the active flow
	 */
	private updateStep(index: number, update: Partial<TxStep>) {
		if (!this._flow) return;
		this.updateStepOn(this._flow, index, update);
	}

	/**
	 * Update a step on a specific flow.
	 *
	 * Used where a run must record something about its OWN flow regardless of
	 * what the store currently points at — notably a just-submitted transaction
	 * hash, which has to survive the run being superseded.
	 */
	private updateStepOn(flow: TxFlowState, index: number, update: Partial<TxStep>) {
		if (index < 0 || index >= flow.steps.length) return;
		flow.steps[index] = { ...flow.steps[index], ...update };
	}

	/**
	 * Retry the failed flow from its failed step. Steps that already
	 * succeeded are not re-executed; a step that failed while confirming
	 * re-waits for its already-submitted transaction.
	 */
	async retry() {
		if (!this._flow || this._flow.status !== 'error') return;
		// Its terms are spent: a retry would send them again
		if (this._flow.needsRestart) return;

		const resumeIndex = this._flow.currentStepIndex;
		if (resumeIndex < 0 || resumeIndex >= this._stepDefs.length) return;

		// Clear the failure, keeping the step's txHash so a confirming-stage
		// failure resumes the receipt wait instead of re-submitting
		this._flow.error = undefined;
		this.updateStep(resumeIndex, { status: 'idle', error: undefined });

		await this.executeSteps(this._stepDefs, resumeIndex);
	}

	/** Start the steps of a flow waiting on its review */
	confirm() {
		if (this._flow?.status === 'review') this.settleReview(true);
	}

	/**
	 * Close the transaction modal.
	 *
	 * A flow that is still running is cancelled, not just hidden: the
	 * executeSteps loop bails at its next `this._flow` guard, so no further
	 * step prompts the wallet after the user dismisses the modal. (A
	 * transaction already submitted on-chain can't be recalled, but no new one
	 * is sent.) That includes a flow waiting on a Safe proposal: its poll
	 * stops, and the proposal stays in the Safe to execute once signed. A
	 * finished flow — success or error — has no loop running, so this just
	 * hides it.
	 */
	close() {
		this.isOpen = false;
		if (this._flow && this._flow.status !== 'success' && this._flow.status !== 'error') {
			this.stopRun();
			this._prepEpoch++;
			this._flow = null;
			this._stepDefs = [];
			this._onSuccess = undefined;
			this._signer = null;
		}
	}

	/**
	 * Dismiss and reset the flow
	 */
	dismiss() {
		this.isOpen = false;
		this.stopRun();
		this._prepEpoch++;
		this._flow = null;
		this._stepDefs = [];
		this._onSuccess = undefined;
		this._signer = null;
	}
}

/**
 * Run a flow's success callback without letting it affect the flow: the
 * transaction has landed, and a refresh that throws must not turn that into
 * an error on screen.
 */
function runSuccessCallback(onSuccess: (() => unknown) | undefined) {
	if (!onSuccess) return;
	try {
		const result = onSuccess();
		if (result instanceof Promise) {
			result.catch((e) => console.error('Flow success callback failed:', e));
		}
	} catch (e) {
		console.error('Flow success callback failed:', e);
	}
}

// Export singleton instance
export const txContext = new TxContextStore();

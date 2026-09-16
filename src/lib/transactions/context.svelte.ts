// Transaction flow context store using Svelte 5 runes

import { getTransactionReceipt, waitForTransactionReceipt } from '@wagmi/core';
import { wagmiConfig, waitForSafeTransaction } from '$lib/web3';
import { wallet } from '$lib/stores';
import type {
	TxFlowState,
	TxFlowStatus,
	TxStep,
	TxStepStatus,
	TxStepDefinition,
	TxRequest
} from './types';

// Svelte 5 runes-based transaction context store
class TxContextStore {
	// Current flow state
	private _flow = $state<TxFlowState | null>(null);

	// Step definitions of the active flow, kept so a failed step can be retried
	private _stepDefs: TxStepDefinition[] = [];

	// Modal visibility
	isOpen = $state(false);

	// Derived getters
	flow = $derived(this._flow);
	currentStep = $derived(
		this._flow && this._flow.currentStepIndex >= 0
			? this._flow.steps[this._flow.currentStepIndex]
			: null
	);
	isComplete = $derived(this._flow?.status === 'success');
	hasError = $derived(this._flow?.status === 'error');
	progress = $derived(
		this._flow ? (this._flow.currentStepIndex + 1) / this._flow.steps.length : 0
	);

	/**
	 * Start a new transaction flow
	 */
	async startFlow<T extends TxRequest>(
		request: T,
		definition: {
			title: string;
			getSteps: (request: T) => Promise<TxStepDefinition[]>;
			getSuccessMessage: (request: T) => string;
			getBackLink?: (request: T) => { path: string; label: string };
			getSuccessLink?: (request: T) => { path: string; label: string };
		}
	) {
		// Build steps from definition
		const stepDefs = await definition.getSteps(request);

		// Filter out skipped steps
		const activeSteps: { def: TxStepDefinition; step: TxStep }[] = [];
		for (const def of stepDefs) {
			const shouldSkip = def.shouldSkip ? await def.shouldSkip() : false;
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

		// Initialize flow state
		this._flow = {
			id: request.flowId,
			title: definition.title,
			steps: activeSteps.map((s) => s.step),
			currentStepIndex: 0,
			status: 'idle',
			successMessage: definition.getSuccessMessage(request),
			backLink: definition.getBackLink?.(request),
			successLink: definition.getSuccessLink?.(request)
		};

		this.isOpen = true;

		// Execute steps sequentially
		this._stepDefs = activeSteps.map((s) => s.def);
		await this.executeSteps(this._stepDefs, 0);
	}

	/**
	 * Execute steps in sequence, starting from the given index.
	 *
	 * The loop only ever mutates the flow it was started for: after every
	 * await it re-checks that this._flow is still the same object, so a
	 * suspended loop (wallet prompt open, receipt pending) cannot hijack a
	 * newer flow started after a dismiss, and retry() cannot race startFlow.
	 */
	private async executeSteps(stepDefs: TxStepDefinition[], startIndex: number) {
		const flow = this._flow;
		if (!flow) return;

		flow.status = 'pending';

		for (let i = startIndex; i < stepDefs.length; i++) {
			if (this._flow !== flow) return; // Flow was cancelled or replaced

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
					if (this._flow !== flow) return;

					if (receipt?.status === 'success') {
						this.updateStepStatus(i, 'success');
						continue;
					}
					if (receipt?.status === 'reverted') {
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
					// Update step status to pending
					this.updateStepStatus(i, 'pending');

					// Execute the step
					const submitted = await def.execute();
					if (this._flow !== flow) return;

					// A Safe returns a safeTxHash (not a mined hash); an EOA
					// returns the real transaction hash.
					if (wallet.isSafe) {
						safeTxHash = submitted;
						this.updateStep(i, { status: 'confirming', safeTxHash });
					} else {
						txHash = submitted;
						this.updateStep(i, { status: 'confirming', txHash });
					}
				}

				// Resolve a Safe proposal to its mined hash before the receipt
				// wait. Gated on !txHash (not wallet.isSafe) so a resolved Safe
				// retry doesn't re-poll an already-mined hash into a 404 loop.
				if (!txHash && safeTxHash) {
					const mined = await waitForSafeTransaction(safeTxHash);
					if (this._flow !== flow) return;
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
				const receipt = await waitForTransactionReceipt(wagmiConfig, {
					hash: txHash,
					confirmations: 1
				});
				if (this._flow !== flow) return;

				if (receipt.status !== 'success') {
					throw new Error('Transaction reverted on-chain');
				}

				// Mark step as success
				this.updateStepStatus(i, 'success');
			} catch (e) {
				if (this._flow !== flow) return;

				const error = e instanceof Error ? e : new Error('Transaction failed');

				// Mark step as error
				this.updateStep(i, {
					status: 'error',
					error: {
						name: error.name,
						message: error.message
					}
				});

				// Mark flow as error
				flow.status = 'error';
				flow.error = error.message;
				return;
			}
		}

		// All steps completed successfully
		if (this._flow === flow) {
			flow.status = 'success';
		}
	}

	/**
	 * Update a step's status
	 */
	private updateStepStatus(index: number, status: TxStepStatus) {
		if (!this._flow || index >= this._flow.steps.length) return;
		this._flow.steps[index] = { ...this._flow.steps[index], status };
	}

	/**
	 * Update a step with partial data
	 */
	private updateStep(index: number, update: Partial<TxStep>) {
		if (!this._flow || index >= this._flow.steps.length) return;
		this._flow.steps[index] = { ...this._flow.steps[index], ...update };
	}

	/**
	 * Retry the failed flow from its failed step. Steps that already
	 * succeeded are not re-executed; a step that failed while confirming
	 * re-waits for its already-submitted transaction.
	 */
	async retry() {
		if (!this._flow || this._flow.status !== 'error') return;

		const resumeIndex = this._flow.currentStepIndex;
		if (resumeIndex < 0 || resumeIndex >= this._stepDefs.length) return;

		// Clear the failure, keeping the step's txHash so a confirming-stage
		// failure resumes the receipt wait instead of re-submitting
		this._flow.error = undefined;
		this.updateStep(resumeIndex, { status: 'idle', error: undefined });

		await this.executeSteps(this._stepDefs, resumeIndex);
	}

	/**
	 * Close the transaction modal.
	 *
	 * A flow that is still running is cancelled, not just hidden: the
	 * executeSteps loop bails at its next `this._flow` guard, so no further
	 * step prompts the wallet after the user dismisses the modal. (A
	 * transaction already submitted on-chain can't be recalled, but no new one
	 * is sent.) A finished flow — success or error — has no loop running, so
	 * this just hides it.
	 */
	close() {
		this.isOpen = false;
		if (this._flow && this._flow.status !== 'success' && this._flow.status !== 'error') {
			this._flow = null;
			this._stepDefs = [];
		}
	}

	/**
	 * Dismiss and reset the flow
	 */
	dismiss() {
		this.isOpen = false;
		this._flow = null;
		this._stepDefs = [];
	}

	/**
	 * Clear any error and allow retry
	 */
	clearError() {
		if (this._flow && this._flow.status === 'error') {
			this._flow.status = 'idle';
			this._flow.error = undefined;
			// Reset current step to idle
			if (this._flow.currentStepIndex >= 0) {
				this.updateStep(this._flow.currentStepIndex, {
					status: 'idle',
					error: undefined
				});
			}
		}
	}
}

// Export singleton instance
export const txContext = new TxContextStore();

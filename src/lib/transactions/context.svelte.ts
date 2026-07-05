// Transaction flow context store using Svelte 5 runes

import { waitForTransactionReceipt } from '@wagmi/core';
import { wagmiConfig } from '$lib/web3';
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
	 * Execute steps in sequence, starting from the given index
	 */
	private async executeSteps(stepDefs: TxStepDefinition[], startIndex: number) {
		if (!this._flow) return;

		this._flow.status = 'pending';

		for (let i = startIndex; i < stepDefs.length; i++) {
			if (!this._flow) return; // Flow was cancelled

			this._flow.currentStepIndex = i;
			const def = stepDefs[i];

			try {
				// A step keeps its txHash once submitted — if it failed while
				// waiting for the receipt, re-wait for the same transaction
				// instead of submitting a duplicate
				const existingHash = this._flow.steps[i]?.txHash;
				let txHash: `0x${string}`;

				if (existingHash) {
					txHash = existingHash;
					this.updateStep(i, { status: 'confirming', txHash });
				} else {
					// Update step status to pending
					this.updateStepStatus(i, 'pending');

					// Execute the step
					txHash = await def.execute();

					// Update with tx hash and wait for confirmation
					this.updateStep(i, { status: 'confirming', txHash });
				}

				// Wait for transaction receipt
				await waitForTransactionReceipt(wagmiConfig, {
					hash: txHash,
					confirmations: 1
				});

				// Mark step as success
				this.updateStepStatus(i, 'success');
			} catch (e) {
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
				this._flow.status = 'error';
				this._flow.error = error.message;
				return;
			}
		}

		// All steps completed successfully
		if (this._flow) {
			this._flow.status = 'success';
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
	 * Close the transaction modal
	 */
	close() {
		this.isOpen = false;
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

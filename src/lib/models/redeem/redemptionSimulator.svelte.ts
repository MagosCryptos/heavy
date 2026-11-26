// What the redeem pages read: the simulation of the redemption typed in and,
// on a shut-down branch, the troves an urgent redemption can take BOLD from.
// Create during component initialisation.

import { fetchRedeemableTroves } from '#lib/internals/redemption/redeemableTroves.js';
import type { RedemptionQuote } from '#lib/internals/protocol/rules.js';
import { simulateRedemption } from '#lib/internals/redemption/truncate.js';
import type { BranchId } from '#lib/types/index.js';
import { DerivedResource } from '#lib/utils/reactive/derivedResource.svelte.js';

/**
 * The redemption simulation via RedemptionHelper.truncateRedemption: routing
 * across branches, effective fee, and truncation. The quote records the inputs
 * it was computed for, so a submit can never pair a new amount with floors and
 * fee from an older simulation (`simulationFor`, internals/protocol/rules.ts). Not an
 * DerivedResource: an in-flight result has to survive the page's refresh ticks.
 */
export class RedemptionSimulator {
	quote = $state<RedemptionQuote | null>(null);
	state = $state<'idle' | 'loading' | 'error'>('idle');
	#seq = 0;
	#applied = 0;

	/** `tick` changes when the quote should be taken again with the same inputs */
	constructor(inputs: { amount: () => bigint; iterations: () => number; tick: () => number }) {
		$effect(() => {
			void inputs.tick();
			const amount = inputs.amount();
			const iterations = inputs.iterations();
			const seq = ++this.#seq;

			if (amount === 0n) {
				this.quote = null;
				this.state = 'idle';
				return;
			}

			this.state = 'loading';
			const timer = setTimeout(async () => {
				try {
					const result = await simulateRedemption(amount, iterations);
					// Accept any result that is fresher than the applied quote and
					// still matches the current inputs — a slow response can
					// outlive the next 12s refresh tick and remain perfectly valid
					if (
						seq > this.#applied &&
						amount === inputs.amount() &&
						iterations === inputs.iterations()
					) {
						this.#applied = seq;
						this.quote = { amount, iterations, simulation: result };
						this.state = 'idle';
					}
				} catch (error) {
					console.error('Redemption simulation failed:', error);
					if (seq === this.#seq) {
						this.quote = null;
						this.state = 'error';
					}
				}
			}, 300);

			return () => clearTimeout(timer);
		});
	}
}

/** The troves of a shut-down branch an urgent redemption can take from; none while no branch is chosen */
export function redeemableTroves(branchId: () => BranchId | undefined) {
	return new DerivedResource(
		() => {
			const id = branchId();
			return id === undefined ? null : () => fetchRedeemableTroves(id);
		},
		{ label: 'fetch redeemable troves', invalidatedBy: 'branches' }
	);
}

// What the redeem pages read: the simulation of the redemption typed in and,
// on a shut-down branch, the troves an urgent redemption can take BOLD from.
// Create during component initialisation.

import { fetchRedeemableTroves } from '#lib/internals/redemption/redeemableTroves.js';
import type { RedeemableTrove, RedemptionQuote } from '#lib/internals/protocol/rules.js';
import { simulateRedemption } from '#lib/internals/redemption/truncate.js';
import type { BranchId } from '#lib/types/index.js';
import { Web3Value } from '#lib/web3state/index.js';

/**
 * The redemption simulation via RedemptionHelper.truncateRedemption: routing
 * across branches, effective fee, and truncation. The quote records the inputs
 * it was computed for, so a submit can never pair a new amount with floors and
 * fee from an older simulation (`simulationFor`, internals/protocol/rules.ts).
 */
export class RedemptionSimulator {
	readonly #value: Web3Value<RedemptionQuote>;
	/**
	 * The latest simulation, with the inputs it was taken for. Null while there
	 * is none, and when the latest one failed: its fee and floors are the
	 * redemption's slippage protection, so one a refresh couldn't confirm goes.
	 */
	readonly quote: RedemptionQuote | null;
	readonly state: 'idle' | 'loading' | 'error';

	constructor(inputs: { amount: () => bigint; iterations: () => number }) {
		this.#value = new Web3Value({
			label: 'simulate the redemption',
			debounce: true,
			forgetUnshown: true,
			// Its fee and floors are the redeem step's terms
			droppedBy: 'quotes',
			// The simulation, carrying what it was made for
			read: async (amount: bigint, iterations: number) => ({
				amount,
				iterations,
				simulation: await simulateRedemption(amount, iterations)
			}),
			of: () => {
				const amount = inputs.amount();
				const iterations = inputs.iterations();
				return amount === 0n ? null : [amount, iterations];
			}
		});
		this.quote = $derived(this.#value.error ? null : this.#value.current);
		this.state = $derived(this.#value.loading ? 'loading' : this.#value.error ? 'error' : 'idle');
	}
}

/** The troves of a shut-down branch an urgent redemption can take from; none while no branch is chosen */
export function valueOfRedeemableTroves(
	branchId: () => BranchId | undefined
): Web3Value<RedeemableTrove[]> {
	return new Web3Value({
		label: 'fetch redeemable troves',
		// The urgent redemption step's troves and floor are worked out from them
		droppedBy: 'quotes',
		read: fetchRedeemableTroves,
		of: () => {
			const id = branchId();
			return id === undefined ? null : [id];
		}
	});
}

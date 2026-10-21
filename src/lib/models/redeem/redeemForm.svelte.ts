// The redeem page's form: the BOLD typed in, the iteration limit, the
// simulation taken for them, what it plans to send, and the request that
// makes. The page kept all of it among its markup. Create it while the page
// initialises, as the effects inside need.

import type { Address } from '#lib/types/index.js';
import type { RedeemBoldRequest } from '#lib/transactions/types.js';
import { wallet } from '#lib/stores/index.js';
import {
	REDEMPTION_MAX_ITERATIONS_PER_COLL,
	REDEMPTION_SLIPPAGE_TOLERANCE,
	canSubmitRedemption,
	planRedemption,
	redemptionRateToPercent,
	simulationFor
} from '#lib/internals/protocol/rules.js';
import { poll } from '#lib/utils/reactive/poll.js';
import { RedeemAmount } from './redeemAmount.svelte.js';
import { RedemptionSimulator } from './redemptionSimulator.svelte.js';

// The quote (simulation + balance) is refreshed while the page is open so
// a delayed submit doesn't carry a stale fee/floors; matches the reference
// frontend's refetch interval
const QUOTE_REFRESH_MS = 12_000;

export class RedeemForm {
	/** The BOLD typed in, and the wallet's balance it is checked against */
	readonly input = new RedeemAmount();
	/** The most loans taken from each collateral, which the simulation is taken for */
	maxIterations = $state(REDEMPTION_MAX_ITERATIONS_PER_COLL);

	#refreshTick = $state(0);

	/** The simulation of the amount typed, kept with the inputs it was taken for */
	readonly simulator = new RedemptionSimulator({
		amount: () => this.input.amount,
		iterations: () => this.maxIterations,
		tick: () => this.#refreshTick
	});

	/** The simulation, once it is the one for the amount and limit on screen */
	readonly simulation = $derived(
		simulationFor(this.simulator.quote, this.input.amount, this.maxIterations)
	);
	/** What the simulation says the redemption does; null until there is one */
	readonly plan = $derived(
		this.simulation !== null ? planRedemption(this.input.amount, this.simulation) : null
	);
	/** The amount sent (capped when the iteration limit truncates) */
	readonly submitAmount = $derived(this.plan?.submitAmount ?? this.input.amount);
	/** The redemption fee, in percent */
	readonly feePercent = $derived(
		this.simulation ? redemptionRateToPercent(this.simulation.feePct) : null
	);

	/**
	 * Whether it may be sent: the simulation provides the slippage floors, so
	 * it must have loaded (for the current inputs), found something redeemable,
	 * and the wallet must hold the BOLD being sent
	 */
	readonly isValid = $derived(
		wallet.isConnected &&
			this.plan !== null &&
			canSubmitRedemption(this.plan, this.input.balance.current)
	);

	constructor() {
		$effect(() =>
			poll(() => {
				this.#refreshTick += 1;
				this.input.balance.refresh();
			}, QUOTE_REFRESH_MS)
		);
	}

	/** After a redemption was confirmed: the amount is spent */
	reset() {
		this.input.reset();
	}

	/** What to send, or null when it can't be sent */
	request(account: Address): RedeemBoldRequest | null {
		const simulation = this.simulation;
		if (!this.isValid || !simulation) return null;
		return {
			flowId: 'redeemBold',
			account,
			amount: this.submitAmount,
			maxIterationsPerCollateral: this.maxIterations,
			feePct: simulation.feePct,
			collRedeemed: simulation.collRedeemed,
			slippageTolerance: REDEMPTION_SLIPPAGE_TOLERANCE
		};
	}
}

// The redeem page's form: the BOLD typed in, the iteration limit, the
// simulation taken for them, what it plans to send, and the request that
// makes. The page kept all of it among its markup. Create it while the page
// initialises: its $deriveds are then the page's, and a value read through
// one is shown.

import type { Address } from '#lib/types/index.js';
import type { RedeemBoldRequest } from '#lib/state/transactions/index.js';
import { wallet } from '#lib/state/index.js';
import {
	REDEMPTION_MAX_ITERATIONS_PER_COLL,
	REDEMPTION_SLIPPAGE_TOLERANCE,
	canSubmitRedemption,
	planRedemption,
	redemptionRateToPercent,
	simulationFor
} from '#lib/internals/protocol/rules.js';
import { RedeemAmount } from './redeemAmount.svelte.js';
import { RedemptionSimulator } from './redemptionSimulator.svelte.js';

export class RedeemForm {
	/** The BOLD typed in, and the wallet's balance it is checked against */
	readonly input = new RedeemAmount();
	/** The most loans taken from each collateral, which the simulation is taken for */
	maxIterations = $state(REDEMPTION_MAX_ITERATIONS_PER_COLL);

	/** The simulation of the amount typed, kept with the inputs it was taken for */
	readonly simulator = new RedemptionSimulator({
		amount: () => this.input.amount,
		iterations: () => this.maxIterations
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
		wallet.isConnected && this.plan !== null && canSubmitRedemption(this.plan, this.input.balance)
	);

	/**
	 * How far what is received may fall under the simulation, in percent, and the
	 * fee rise over it, in percentage points: past either the transaction reverts
	 */
	readonly tolerancePercent = Number(REDEMPTION_SLIPPAGE_TOLERANCE) / 1e16;

	/** After a redemption was confirmed: the amount is spent */
	reset() {
		this.input.reset();
	}

	/** What to send, or null when it can't be sent */
	request(account: Address): RedeemBoldRequest | null {
		const simulation = this.simulation;
		if (!this.isValid || !simulation) return null;
		return {
			recipeId: 'redeemBold',
			account,
			amount: this.submitAmount,
			maxIterationsPerCollateral: this.maxIterations,
			feePct: simulation.feePct,
			collRedeemed: simulation.collRedeemed,
			slippageTolerance: REDEMPTION_SLIPPAGE_TOLERANCE
		};
	}
}

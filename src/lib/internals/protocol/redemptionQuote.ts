// The redeem page's money logic: which simulation a submit may use, how much
// BOLD it sends, and whether it may be sent at all. The simulation carries the
// fee and the per-branch collateral floors the flow signs, so pairing an
// amount with a simulation run for a different amount would sign terms the
// user never saw.

import { getTruncatedAmount, type RedemptionSimulation } from './redemptionSimulation.js';

const ONE = 10n ** 18n;

/** A simulation together with the inputs it was run for */
export interface RedemptionQuote {
	amount: bigint;
	iterations: number;
	simulation: RedemptionSimulation;
}

/** The quote's simulation if it was run for exactly these inputs, otherwise null */
export function simulationFor(
	quote: RedemptionQuote | null,
	amount: bigint,
	iterations: number
): RedemptionSimulation | null {
	return quote !== null && quote.amount === amount && quote.iterations === iterations
		? quote.simulation
		: null;
}

interface RedemptionPlan {
	/** What the transaction sends: the request, capped at truncatedBold when the iteration limit applies */
	submitAmount: bigint;
	/** The iteration limit cuts the request down (more iterations may raise it) */
	isTruncated: boolean;
	/** No branch has anything redeemable: truncatedBold is 0, or there are no floors */
	nothingRedeemable: boolean;
	/** The fee on the redeemed BOLD, in BOLD (18 decimals) */
	feeBold: bigint;
}

/**
 * What a redemption of `requested` BOLD will do under `simulation`. On chain
 * the fee rate is set by the attempted amount, so a request above what the
 * iterations can redeem is capped at truncatedBold rather than sent whole.
 */
export function planRedemption(
	requested: bigint,
	simulation: RedemptionSimulation
): RedemptionPlan {
	const truncated = getTruncatedAmount(requested, simulation.truncatedBold);
	return {
		submitAmount: truncated ?? requested,
		isTruncated: truncated !== null,
		nothingRedeemable: simulation.collRedeemed.length === 0 || simulation.truncatedBold === 0n,
		feeBold: (simulation.truncatedBold * simulation.feePct) / ONE
	};
}

/** Whether the plan may be submitted by an account holding `balance` BOLD (null: not read) */
export function canSubmitRedemption(plan: RedemptionPlan, balance: bigint | null): boolean {
	return (
		!plan.nothingRedeemable &&
		plan.submitAmount > 0n &&
		balance !== null &&
		plan.submitAmount <= balance
	);
}

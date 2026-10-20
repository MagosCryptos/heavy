import { describe, it, expect } from 'vitest';
import {
	simulationFor,
	planRedemption,
	canSubmitRedemption,
	type RedemptionQuote
} from '#lib/internals/protocol/redemptionQuote.js';
import type { RedemptionSimulation } from '#lib/internals/protocol/redemptionSimulation.js';

/**
 * The redeem page's quote binding, iteration cap and submit amount, moved out
 * of the page (where they were untested) so they can be pinned here.
 */

const WAD = 10n ** 18n;
const FEE = 5n * 10n ** 15n; // 0.5%

function sim(truncatedBold: bigint, collRedeemed = [WAD, 0n, 0n]): RedemptionSimulation {
	return { truncatedBold, feePct: FEE, collRedeemed };
}

describe('simulationFor', () => {
	const quote: RedemptionQuote = {
		amount: 100n * WAD,
		iterations: 25,
		simulation: sim(100n * WAD)
	};

	it('returns the simulation while the amount and iterations are the ones it was run for', () => {
		expect(simulationFor(quote, 100n * WAD, 25)).toBe(quote.simulation);
	});

	// A submit must never pair a new amount with an older simulation's fee and
	// floors
	it('returns null once the amount or the iterations change', () => {
		expect(simulationFor(quote, 100n * WAD + 1n, 25)).toBeNull();
		expect(simulationFor(quote, 100n * WAD, 26)).toBeNull();
		expect(simulationFor(null, 100n * WAD, 25)).toBeNull();
	});
});

describe('planRedemption', () => {
	it('sends the request whole when the simulation can redeem all of it', () => {
		const plan = planRedemption(100n * WAD, sim(100n * WAD));

		expect(plan).toEqual({
			submitAmount: 100n * WAD,
			isTruncated: false,
			nothingRedeemable: false,
			feeBold: (100n * WAD * FEE) / WAD
		});
	});

	// truncateRedemption's proportional split rounds down a few wei even when
	// no iteration cap applies
	it('ignores a shortfall of up to 100 wei', () => {
		const plan = planRedemption(100n * WAD, sim(100n * WAD - 100n));

		expect(plan.submitAmount).toBe(100n * WAD);
		expect(plan.isTruncated).toBe(false);
	});

	// The fee rate is set by the attempted amount: sending the whole request
	// would overpay or trip the max-fee check
	it('caps the amount at truncatedBold when the iteration limit cuts it', () => {
		const plan = planRedemption(100n * WAD, sim(100n * WAD - 101n));

		expect(plan.submitAmount).toBe(100n * WAD - 101n);
		expect(plan.isTruncated).toBe(true);
	});

	it('charges the fee on the redeemed amount, not the request', () => {
		expect(planRedemption(500n * WAD, sim(200n * WAD)).feeBold).toBe(WAD);
	});

	it('flags nothing redeemable for a zero truncatedBold or no floors', () => {
		expect(planRedemption(100n * WAD, sim(0n, [0n, 0n, 0n])).nothingRedeemable).toBe(true);
		expect(planRedemption(100n * WAD, sim(100n * WAD, [])).nothingRedeemable).toBe(true);
	});
});

describe('canSubmitRedemption', () => {
	const balance = 1000n * WAD;

	it('allows a plan within the balance', () => {
		expect(canSubmitRedemption(planRedemption(100n * WAD, sim(100n * WAD)), balance)).toBe(true);
	});

	it('checks the capped amount against the balance, not the request', () => {
		const plan = planRedemption(2000n * WAD, sim(800n * WAD));
		expect(canSubmitRedemption(plan, balance)).toBe(true);
		expect(canSubmitRedemption(plan, 799n * WAD)).toBe(false);
	});

	it('refuses an unread balance', () => {
		expect(canSubmitRedemption(planRedemption(100n * WAD, sim(100n * WAD)), null)).toBe(false);
	});

	// The page enabled the button under its own "Nothing to Redeem" notice
	// for a request of 100 wei or less: the dust allowance kept the request
	// whole, so the amount stayed above zero
	it('refuses when nothing is redeemable, even for a dust request', () => {
		expect(canSubmitRedemption(planRedemption(100n, sim(0n, [0n, 0n, 0n])), balance)).toBe(false);
		expect(canSubmitRedemption(planRedemption(100n * WAD, sim(0n, [0n, 0n, 0n])), balance)).toBe(
			false
		);
	});
});

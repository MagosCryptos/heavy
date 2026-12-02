// PROBE lifi-rate: @lifi/sdk 4.13.0, stepComparison, the function that decides what happens when the step a fresh
// request returns differs from the one the user saw (it calls acceptExchangeRateUpdateHook).
// Real: stepComparison and checkStepSlippageThreshold (src/core/tasks/helpers/stepComparison.ts, src/core/utils.ts).
// Fake: the status manager (only updateStepInRoute is called) and the two steps.
import { stepComparison } from '@lifi/sdk';

console.log('PROBE lifi-rate');

const statusManager = { updateStepInRoute: (step) => step };
const token = { symbol: 'TKN', decimals: 18 };
const step = (toAmountMin, toAmount = toAmountMin, slippage) => ({
	action: { slippage, toToken: token },
	estimate: { toAmountMin: String(toAmountMin), toAmount: String(toAmount) }
});

async function run(label, { oldMin, newMin, slippage, hook, interaction = true }) {
	const calls = [];
	const options =
		hook === 'none'
			? {}
			: {
					acceptExchangeRateUpdateHook: async (params) => {
						calls.push(params);
						return hook;
					}
				};
	let outcome;
	try {
		const result = await stepComparison(
			statusManager,
			step(oldMin, oldMin, slippage),
			step(newMin, newMin, slippage),
			interaction,
			options
		);
		outcome = `accepted (toAmountMin now ${result.estimate.toAmountMin})`;
	} catch (e) {
		outcome = `thrown code ${e.code} (${e.name})`;
	}
	const asked = calls.length
		? `hook asked with oldToAmount=${calls[0].oldToAmount} newToAmount=${calls[0].newToAmount} toToken=${calls[0].toToken.symbol}`
		: 'hook not asked';
	console.log(`${label}: ${outcome}; ${asked}`);
}

await run('1. min out 0.4% lower, no slippage set (0.5% default), hook would refuse', {
	oldMin: 1_000_000,
	newMin: 996_000,
	hook: false
});
await run('2. min out 0.6% lower, hook returns true', {
	oldMin: 1_000_000,
	newMin: 994_000,
	hook: true
});
await run('3. min out 0.6% lower, hook returns false', {
	oldMin: 1_000_000,
	newMin: 994_000,
	hook: false
});
await run('4. min out 0.6% lower, hook returns undefined', {
	oldMin: 1_000_000,
	newMin: 994_000,
	hook: undefined
});
await run('5. min out 0.6% lower, no hook given', {
	oldMin: 1_000_000,
	newMin: 994_000,
	hook: 'none'
});
await run('6. min out 0.6% lower, interaction not allowed (background)', {
	oldMin: 1_000_000,
	newMin: 994_000,
	hook: true,
	interaction: false
});
await run('7. min out 2.9% lower, slippage 3% set, hook would refuse', {
	oldMin: 1_000_000,
	newMin: 971_000,
	slippage: 0.03,
	hook: false
});
await run('8. min out 5% higher, hook would refuse', {
	oldMin: 1_000_000,
	newMin: 1_050_000,
	hook: false
});

import type { Web3FlowStepOptions, WriteContract } from '#lib/web3state/index.js';
import type { DataTag } from '#lib/types/index.js';

/**
 * A step a test wrote. Its `send` stands in for the wallet, so it answers with
 * a bare hash, where a recipe's answers with what the `writeContract` it was
 * handed answered with
 */
export type TestStep = Omit<Web3FlowStepOptions, 'send'> & {
	send: (writeContract: WriteContract) => Promise<`0x${string}`>;
};

/** A recipe for `flowContext.startFlow` in a test: these steps, and nothing a real recipe adds */
export function makeRecipe(
	steps: TestStep[],
	title = 'Test Flow',
	invalidates: readonly DataTag[] = []
) {
	return {
		title,
		getSteps: async () => steps,
		getSuccessMessage: () => 'done',
		invalidates
	};
}

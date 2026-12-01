import type { Web3FlowStepOptions } from '#lib/web3state/index.js';
import type { DataTag } from '#lib/types/index.js';

/** A flow definition for `txContext.startFlow` in a test: these steps, and nothing a real flow adds */
export function makeDefinition(
	steps: Web3FlowStepOptions[],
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

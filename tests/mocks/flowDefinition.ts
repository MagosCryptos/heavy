import type { TxStepDefinition } from '#lib/transactions/types.js';
import type { DataTag } from '#lib/query/invalidation.js';

/** A flow definition for `txContext.startFlow` in a test: these steps, and nothing a real flow adds */
export function makeDefinition(
	steps: TxStepDefinition[],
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

// A Safe as the web3state layer sees an account whose wallet hands back a request
// in place of a transaction (`Deferral`): what it returns from a send is a
// proposal's safeTxHash, which the Safe Transaction Service resolves to the
// transaction that executed it once the owners have signed, or, where the
// owner executed at once, the hash of that transaction itself; and only the
// Safe's own ExecutionSuccess, for that proposal or in that transaction,
// confirms the step (`web3/wallet/safeExecution.ts`).

import { waitForSafeTransaction } from '#lib/internals/web3/index.js';
import {
	findSafeExecution,
	SAFE_EXECUTION_FAILED_MESSAGE,
	SAFE_EXECUTION_MISSING_MESSAGE
} from '#lib/internals/web3/wallet/safeExecution.js';
import type { Deferral } from '#lib/web3state/index.js';
import type { Address } from '#lib/types/index.js';

export function safeDeferral(safe: Address): Deferral {
	return {
		resolve: (id, signal) => waitForSafeTransaction(id, signal),
		judge: (logs, id) => {
			const execution = findSafeExecution(logs, safe, id);
			// A failed call used the proposal up, so a retry builds a new one; for
			// a missing execution the proposal stays, to be resolved again and
			// never proposed twice
			if (execution === 'failure') return { message: SAFE_EXECUTION_FAILED_MESSAGE, spent: true };
			if (execution === 'missing') return { message: SAFE_EXECUTION_MISSING_MESSAGE, spent: false };
			return null;
		}
	};
}

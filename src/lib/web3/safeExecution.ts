// What a mined receipt says about one Safe transaction.
//
// The Safe Transaction Service resolves a safeTxHash to the hash of the
// transaction that executed it, and nothing checked that answer. A wrong or
// malicious answer naming any successful transaction made the step succeed.
// And a Safe can mine successfully while the call inside it failed: it emits
// ExecutionFailure and the outer transaction still succeeds. Only an
// ExecutionSuccess for this safeTxHash, emitted by the user's own Safe,
// confirms the step.

/** keccak256("ExecutionSuccess(bytes32,uint256)") */
const EXECUTION_SUCCESS = '0x442e715f626346e8c54381002da614f62bee8d27386535b2521ec8540898556e';
/** keccak256("ExecutionFailure(bytes32,uint256)") */
const EXECUTION_FAILURE = '0x23428b18acfb3ea64b08dc0c1d296ea9c09702c09083ca5272e64d115b687d23';

export const SAFE_EXECUTION_FAILED_MESSAGE =
	'Your Safe executed this transaction, but the call inside it failed.';
export const SAFE_EXECUTION_MISSING_MESSAGE =
	"The Safe Transaction Service reported a transaction that didn't execute this one from your Safe.";

export type SafeExecution = 'success' | 'failure' | 'missing';

interface LogLike {
	address: string;
	topics: readonly string[];
	data: string;
}

export function findSafeExecution(
	logs: readonly LogLike[],
	safe: string,
	safeTxHash: string
): SafeExecution {
	for (const log of logs) {
		if (log.address.toLowerCase() !== safe.toLowerCase()) continue;
		const [first, indexedHash] = log.topics;
		const topic0 = first?.toLowerCase();
		if (topic0 !== EXECUTION_SUCCESS && topic0 !== EXECUTION_FAILURE) continue;
		// Safe 1.4.1 indexes txHash; 1.3.0 puts it first in the data
		const hash = indexedHash ?? (log.data.length >= 66 ? log.data.slice(0, 66) : undefined);
		if (hash?.toLowerCase() !== safeTxHash.toLowerCase()) continue;
		return topic0 === EXECUTION_SUCCESS ? 'success' : 'failure';
	}
	return 'missing';
}

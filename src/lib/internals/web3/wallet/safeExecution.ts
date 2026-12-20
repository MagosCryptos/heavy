// What a mined receipt says about one Safe transaction.
//
// The Safe Transaction Service resolves a safeTxHash to the hash of the
// transaction that executed it, and nothing checked that answer. A wrong or
// malicious answer naming any successful transaction made the step succeed.
// And a Safe can mine successfully while the call inside it failed: it emits
// ExecutionFailure and the outer transaction still succeeds. Only an
// ExecutionSuccess for this safeTxHash, emitted by the user's own Safe,
// confirms the step; or, where the Safe's wallet answered with the executing
// transaction itself (its owner executed at once), the Safe's ExecutionSuccess
// in that very transaction.

/** keccak256("ExecutionSuccess(bytes32,uint256)") */
const EXECUTION_SUCCESS = '0x442e715f626346e8c54381002da614f62bee8d27386535b2521ec8540898556e';
/** keccak256("ExecutionFailure(bytes32,uint256)") */
const EXECUTION_FAILURE = '0x23428b18acfb3ea64b08dc0c1d296ea9c09702c09083ca5272e64d115b687d23';

export const SAFE_EXECUTION_FAILED_MESSAGE =
	'Your Safe executed this transaction, but the call inside it failed.';
export const SAFE_EXECUTION_MISSING_MESSAGE =
	"The transaction reported for this one didn't execute it from your Safe.";

/**
 * What a mined receipt's `logs` say of the Safe transaction its wallet
 * answered with `id`: a proposal's safeTxHash, which the Safe's event names,
 * or the hash of the executing transaction, which the event's log carries. In
 * the second case a failure counts before a success: such a transaction can
 * execute several of the Safe's, and which one was asked for is not said.
 */
export function findSafeExecution(
	logs: readonly {
		address: string;
		topics: readonly string[];
		data: string;
		transactionHash?: string | null;
	}[],
	safe: string,
	id: string
): 'success' | 'failure' | 'missing' {
	let executed: 'success' | 'failure' | 'missing' = 'missing';
	for (const log of logs) {
		if (log.address.toLowerCase() !== safe.toLowerCase()) continue;
		const [first, indexedHash] = log.topics;
		const topic0 = first?.toLowerCase();
		if (topic0 !== EXECUTION_SUCCESS && topic0 !== EXECUTION_FAILURE) continue;
		const outcome = topic0 === EXECUTION_SUCCESS ? 'success' : 'failure';
		// Safe 1.4.1 indexes txHash; 1.3.0 puts it first in the data
		const hash = indexedHash ?? (log.data.length >= 66 ? log.data.slice(0, 66) : undefined);
		if (hash?.toLowerCase() === id.toLowerCase()) return outcome;
		if (log.transactionHash?.toLowerCase() === id.toLowerCase() && executed !== 'failure') {
			executed = outcome;
		}
	}
	return executed;
}

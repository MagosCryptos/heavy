import { BaseError, ContractFunctionRevertedError, InternalRpcError } from './sharedPackages.js';

/**
 * The revert a failed call is, or null where something else failed. viem words
 * every answer of code -32603 (an internal error) as a revert, with the
 * answer's text for its reason: a node that could not run the call, a wallet
 * whose device was refused. Such an answer is one only where it hands back the
 * revert's data, as a wallet passes on what its node said, or says so in words
 */
export function revertOf(error: unknown): ContractFunctionRevertedError | null {
	if (!(error instanceof BaseError)) return null;
	const revert = error.walk((e) => e instanceof ContractFunctionRevertedError);
	if (!(revert instanceof ContractFunctionRevertedError)) return null;
	if (!error.walk((e) => e instanceof InternalRpcError)) return revert;
	const { raw = '0x', reason = '' } = revert;
	return raw !== '0x' || /revert/i.test(reason) ? revert : null;
}

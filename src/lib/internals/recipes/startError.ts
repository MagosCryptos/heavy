// Human-readable message for a flow that never started.
//
// A flow is built (its recipe's getSteps()) BEFORE the modal opens,
// because the step list decides what the modal renders. Anything that step
// building does — allowance reads, a staking-proxy bytecode probe, a DEX
// quote, a deliberate `throw` such as the redeem recipe's "preview unavailable"
// — therefore rejects out of `start` with no transaction UI on screen at
// all. A caller that only console.errors leaves the user looking at a button
// that appears to have done nothing.
//
// Every call site should catch and surface this, so a failed preparation is
// as visible as a failed transaction.

import {
	TROVE_NOT_OWNED_MESSAGE,
	NOT_ZAPPER_RECEIVER_LEVERAGE_MESSAGE,
	NOT_ZAPPER_RECEIVER_CLOSE_MESSAGE,
	NOT_ZAPPER_RECEIVER_ADD_AND_BORROW_MESSAGE,
	ZAPPER_MAY_NOT_PAY_IN_MESSAGE
} from '#lib/internals/troves/troveData.js';
import { describeTxError } from './errors.js';
import { USER_PROXY_MISMATCH_MESSAGE } from '#lib/internals/governance/userProxy.js';
import {
	SAFE_CHECK_FAILED_MESSAGE,
	SAFE_SILENT_VERSION_MESSAGE,
	SAFE_UNSUPPORTED_MESSAGE
} from '#lib/internals/web3/wallet/safeMessages.js';

/** A recipe's whole-sentence reason not to start its flow, shown as it is */
export class FlowRefusal extends Error {}

export function describeFlowStartError(error: unknown): string {
	if (!(error instanceof Error) || !error.message) {
		return 'Could not prepare the transaction. Check your connection and try again.';
	}

	// An ownership mismatch is not a preparation failure the user can retry
	// their way out of — it means the loan on screen is not theirs (a stale
	// position left over from another account). Say that instead of wrapping it
	// in "could not prepare".
	if (error.message === TROVE_NOT_OWNED_MESSAGE) {
		return "This loan belongs to a different account. Reconnect the wallet that owns it, or reload to see this account's loans.";
	}

	// Refusals that already explain themselves and what to do instead
	if (
		error.message === NOT_ZAPPER_RECEIVER_LEVERAGE_MESSAGE ||
		error.message === NOT_ZAPPER_RECEIVER_CLOSE_MESSAGE ||
		error.message === NOT_ZAPPER_RECEIVER_ADD_AND_BORROW_MESSAGE ||
		error.message === ZAPPER_MAY_NOT_PAY_IN_MESSAGE
	) {
		return `${error.message[0]!.toUpperCase()}${error.message.slice(1)}.`;
	}

	// These are whole sentences, with nothing to add
	if (
		error instanceof FlowRefusal ||
		error.message === SAFE_CHECK_FAILED_MESSAGE ||
		error.message === SAFE_SILENT_VERSION_MESSAGE ||
		error.message === SAFE_UNSUPPORTED_MESSAGE
	) {
		return error.message;
	}

	// The RPC named a different staking proxy than the one computed locally:
	// approving it could hand LQTY to someone else, so nothing is sent
	if (error.message === USER_PROXY_MISMATCH_MESSAGE) {
		return 'Staking is blocked: your RPC reported a different governance proxy address than the one computed for your account. Nothing was sent. Try again later, or switch to a different RPC.';
	}

	return `Could not prepare the transaction: ${describeTxError(error)}`;
}

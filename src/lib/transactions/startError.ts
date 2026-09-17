// Human-readable message for a flow that never started.
//
// txContext.startFlow awaits definition.getSteps() BEFORE opening the modal,
// because the step list decides what the modal renders. Anything that step
// building does — allowance reads, a staking-proxy bytecode probe, a DEX
// quote, a deliberate `throw` such as the redeem flow's "preview unavailable"
// — therefore rejects out of startFlow with no transaction UI on screen at
// all. A caller that only console.errors leaves the user looking at a button
// that appears to have done nothing.
//
// Every call site should catch and surface this, so a failed preparation is
// as visible as a failed transaction.

export function describeFlowStartError(error: unknown): string {
	return error instanceof Error && error.message
		? `Could not prepare the transaction: ${error.message}`
		: 'Could not prepare the transaction. Check your connection and try again.';
}

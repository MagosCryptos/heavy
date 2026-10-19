// Compile-time only (`bun run check`; vitest does not run it): a flow is
// written for one kind of request, and startFlow takes it only with that kind.
// A definition's methods used to close over the request they were built from,
// so they accepted any request startFlow was given, and a flow could be started
// with the steps of another request and the id, signer and invalidations of
// this one.

import type { txContext } from '#lib/transactions/context.svelte.js';
import type * as Flows from '#lib/transactions/flows/index.js';
import type { EarnClaimRequest, EarnCompoundRequest } from '#lib/transactions/types.js';

declare const startFlow: typeof txContext.startFlow;
declare const claim: EarnClaimRequest;
declare const compound: EarnCompoundRequest;
declare const earnClaimFlow: typeof Flows.earnClaimFlow;

export function startsOnlyItsOwnKindOfRequest() {
	void startFlow(claim, earnClaimFlow);
	// @ts-expect-error a flow for claiming is not one for compounding
	void startFlow(compound, earnClaimFlow);
}

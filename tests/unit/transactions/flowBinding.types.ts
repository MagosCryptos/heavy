// Compile-time only (`bun run check`; vitest does not run it): a flow is
// written for one kind of request, and startFlow takes it only with that kind.
// A definition's methods used to close over the request they were built from,
// so they accepted any request startFlow was given, and a flow could be started
// with the steps of another request and the id, signer and invalidations of
// this one.

import type { txContext } from '#lib/state/transactions/txContext.svelte.js';
import { defineFlow, type FlowSpec } from '#lib/internals/flows/defineFlow.js';
import type * as Flows from '#lib/internals/flows/index.js';
import type {
	CloseTroveRequest,
	EarnClaimRequest,
	EarnCompoundRequest,
	LegacyCloseTroveRequest,
	OwnTroveRequest
} from '#lib/internals/flows/types.js';

declare const startFlow: typeof txContext.startFlow;
declare const claim: EarnClaimRequest;
declare const compound: EarnCompoundRequest;
declare const earnClaimFlow: typeof Flows.earnClaimFlow;

export function startsOnlyItsOwnKindOfRequest() {
	void startFlow(claim, earnClaimFlow);
	// @ts-expect-error a flow for claiming is not one for compounding
	void startFlow(compound, earnClaimFlow);
}

// A flow for a request that names one of the account's troves says
// `ownTrove: true`, so its steps are built only for a trove the signer owns;
// one for any other request cannot say it
declare const closeSpec: FlowSpec<CloseTroveRequest>;
declare const claimSpec: FlowSpec<EarnClaimRequest>;
declare const legacyCloseSpec: FlowSpec<LegacyCloseTroveRequest>;

export function aTroveFlowSaysItChecksTheOwner() {
	void defineFlow<CloseTroveRequest>({ ...closeSpec, ownTrove: true });
	// @ts-expect-error a flow for a trove has to say it checks the owner
	void defineFlow<CloseTroveRequest>(closeSpec);
	// @ts-expect-error an earn flow names no trove to check
	void defineFlow<EarnClaimRequest>({ ...claimSpec, ownTrove: true });
	// A legacy trove is on other contracts: assertTroveOwner would read the wrong NFT
	void defineFlow<LegacyCloseTroveRequest>(legacyCloseSpec);
}

// The requests it checks: the ones that name a trove of the account, not the legacy one
type Both<A, B> = [A] extends [B] ? ([B] extends [A] ? true : false) : false;
export const theCheckedRequests: Both<
	OwnTroveRequest['flowId'],
	| 'adjustTrove'
	| 'closeTrove'
	| 'adjustInterestRate'
	| 'updateLeverage'
	| 'closeLeverage'
	| 'setBatchManager'
	| 'switchBatchManager'
	| 'removeFromBatch'
> = true;

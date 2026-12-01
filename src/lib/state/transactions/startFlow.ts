// Start the flow a request is for. A request says which flow it is for
// (`flowId`), and each flow is named for it (`earnDepositFlow`), so a page
// names no flow: it can't hand one kind of request to another kind's flow.

import * as flows from '#lib/internals/flows/index.js';
import type { TxRequest } from '#lib/internals/flows/types.js';
import type { Flow } from '#lib/internals/flows/defineFlow.js';
import type { FlowStartOptions } from '#lib/web3state/index.js';
import { txContext } from './txContext.svelte.js';

/** Every kind of request has the flow named for it, written for that request: a missing or mismatched one fails here */
const FLOWS: {
	[Id in TxRequest['flowId'] as `${Id}Flow`]: Flow<Extract<TxRequest, { flowId: Id }>>;
} = flows;

/** Resolves whether this flow completed in its first run (see `Web3Flow.startFlow`) */
export function startFlow<T extends TxRequest>(
	request: T,
	options?: FlowStartOptions
): Promise<boolean> {
	const flow = FLOWS[`${request.flowId}Flow`] as unknown as Flow<T>;
	return txContext.startFlow(request, flow, options);
}

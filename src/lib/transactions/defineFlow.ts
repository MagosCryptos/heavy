// What a flow is: the definition for one kind of request. The request type is
// fixed here, so startFlow takes a definition only together with a request it
// was written for, and every method reads the request startFlow was given
// rather than one the definition closed over.

import type { TxFlowDefinition, TxRequest } from './types.js';

/** A defined flow always says where Back and success lead */
export type Flow<T extends TxRequest> = Required<TxFlowDefinition<T>>;

/** A flow as written: success leads to the dashboard unless it says otherwise */
export interface FlowSpec<T extends TxRequest> extends Omit<Flow<T>, 'getSuccessLink'> {
	getSuccessLink?: Flow<T>['getSuccessLink'];
}

export function defineFlow<T extends TxRequest>(spec: FlowSpec<T>): Flow<T> {
	return {
		getSuccessLink: () => ({ path: '/', label: 'View Dashboard' }),
		...spec
	};
}

/** The title the modal shows for `request` */
export function flowTitle<T extends TxRequest>(flow: TxFlowDefinition<T>, request: T): string {
	return typeof flow.title === 'function' ? flow.title(request) : flow.title;
}

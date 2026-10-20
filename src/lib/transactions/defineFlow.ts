// What a flow is: the definition for one kind of request. The request type is
// fixed here, so startFlow takes a definition only together with a request it
// was written for, and every method reads the request startFlow was given
// rather than one the definition closed over.

import { assertTroveOwner } from '#lib/internals/troves/troveData.js';
import type { OwnTroveRequest, TxFlowDefinition, TxRequest } from './types.js';

/** A defined flow always says where Back and success lead */
export type Flow<T extends TxRequest> = Required<TxFlowDefinition<T>>;

/** A flow as written: success leads to the dashboard unless it says otherwise */
export interface FlowSpec<T extends TxRequest> extends Omit<Flow<T>, 'getSuccessLink'> {
	getSuccessLink?: Flow<T>['getSuccessLink'];
}

/**
 * A flow for a request that acts on a trove of the account says `ownTrove:
 * true`, and one for any other request cannot: the steps are not built unless
 * the trove is the signer's. The troveId comes from whatever the loan page had
 * on screen and the signer is whoever is connected now; nothing downstream
 * re-checks that they belong together, and adding collateral or repaying is
 * permitted to any caller (see assertTroveOwner).
 */
export function defineFlow<T extends OwnTroveRequest>(
	spec: FlowSpec<T> & { ownTrove: true }
): Flow<T>;
export function defineFlow<T extends Exclude<TxRequest, OwnTroveRequest>>(
	spec: FlowSpec<T>
): Flow<T>;
export function defineFlow<T extends TxRequest>(spec: FlowSpec<T> & { ownTrove?: true }): Flow<T> {
	const { ownTrove, ...definition } = spec;
	return {
		getSuccessLink: () => ({ path: '/', label: 'View Dashboard' }),
		...definition,
		getSteps: ownTrove ? afterOwnerCheck(definition.getSteps) : definition.getSteps
	};
}

/** Steps that are built only for a trove the request's account owns */
function afterOwnerCheck<T extends TxRequest>(getSteps: Flow<T>['getSteps']): Flow<T>['getSteps'] {
	return async (request) => {
		// Only a flow for an OwnTroveRequest gets here (the overloads of defineFlow)
		const { branchId, troveId, account } = request as T & OwnTroveRequest;
		await assertTroveOwner(branchId, BigInt(troveId), account);
		return getSteps(request);
	};
}

/** The title the modal shows for `request` */
export function flowTitle<T extends TxRequest>(flow: TxFlowDefinition<T>, request: T): string {
	return typeof flow.title === 'function' ? flow.title(request) : flow.title;
}

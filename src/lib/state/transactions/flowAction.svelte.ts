// A form's submit: the web3state layer's `Web3FlowAction`, made to say a
// failed start as the app does (`describeFlowStartError`)

import { Web3FlowAction } from '#lib/web3state/index.js';
import { describeFlowStartError } from '#lib/internals/flows/startError.js';

export class FlowAction extends Web3FlowAction {
	constructor() {
		super(describeFlowStartError);
	}
}

// A form's submit (the web3state layer's `FlowAction`), which says a failed
// start as the app does (`describeFlowStartError`)

import { FlowAction as LayerFlowAction } from '#lib/web3state/index.js';
import { describeFlowStartError } from '#lib/internals/flows/startError.js';

export class FlowAction extends LayerFlowAction {
	constructor() {
		super(describeFlowStartError);
	}
}

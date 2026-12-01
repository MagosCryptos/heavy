<script lang="ts">
	// A /loan child route under a context the test supplies, set as the layout
	// sets its own: the context's key is private to the layout. And, for a tab
	// that starts flows, under a flow context, as `AppShell` sets the app's, in
	// an app whose root layout has told the web3state layer its flow settings
	import { untrack, type Component } from 'svelte';
	import { setLoanContext } from '../../src/routes/loan/+layout.svelte';
	import type { LoanContext } from '../../src/lib/state/loans/loanView.js';
	import { setFlowContext, type FlowContext } from '../../src/lib/state/transactions/index.js';
	import { FLOW_SETTINGS } from '../../src/lib/state/transactions/flowSettings.js';
	import { configure } from '../../src/lib/web3state/index.js';

	let {
		Page,
		context,
		flowContext
	}: { Page: Component; context: Partial<LoanContext>; flowContext?: object } = $props();

	setLoanContext(untrack(() => context) as LoanContext);
	const flows = untrack(() => flowContext);
	if (flows) {
		configure({ flows: FLOW_SETTINGS });
		setFlowContext(flows as FlowContext);
	}
</script>

<Page />

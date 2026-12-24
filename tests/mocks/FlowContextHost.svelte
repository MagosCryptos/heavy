<script lang="ts">
	// A page or a component under a flow context the test supplies, set as
	// `AppShell` sets the app's: whatever takes it (`getFlowContext()`) is
	// handed this one. Outside a context, a component that starts flows fails
	// as it is made (`missing_context`), in a test as in the app. And in an app
	// whose root layout has told the web3state layer its flow settings, so a
	// failed start is said as the app says one
	import { untrack, type Component, type Snippet } from 'svelte';
	import { setFlowContext, type FlowContext } from '../../src/lib/state/transactions/index.js';
	import { FLOW_SETTINGS } from '../../src/lib/state/transactions/flowSettings.js';
	import { READ_CONFIG } from '../../src/lib/state/sources/chainSettings.js';
	import { configure } from '../../src/lib/web3state/index.js';

	let {
		Inner,
		props = {},
		flowContext
	}: {
		// A page, a form, a layout: the test knows its props
		// eslint-disable-next-line @typescript-eslint/no-explicit-any
		Inner: Component<any>;
		props?: Record<string, unknown> | { children: Snippet };
		/** The real one (`makeFlowContext()`), or a stand-in whose `start` is the test's */
		flowContext: object;
	} = $props();

	configure({ wagmi: READ_CONFIG, flows: FLOW_SETTINGS });
	setFlowContext(untrack(() => flowContext) as FlowContext);
</script>

<Inner {...props} />

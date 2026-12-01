<script lang="ts">
	// A /loan child route under a context the test supplies, set as the layout
	// sets its own: the context's key is private to the layout
	import { untrack, type Component } from 'svelte';
	import { setLoanContext } from '../../src/routes/loan/+layout.svelte';
	import type { LoanContext } from '../../src/lib/state/models/loan/loanView.js';

	let { Page, context }: { Page: Component; context: Partial<LoanContext> } = $props();

	setLoanContext(untrack(() => context) as LoanContext);
</script>

<Page />

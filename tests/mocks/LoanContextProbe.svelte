<script lang="ts">
	// A child route of the /loan layout that shows what the layout's context says
	import { getLoanContext } from '../../src/routes/loan/+layout.svelte';

	const ctx = getLoanContext();
</script>

<span class="probe-default-tab">{String(ctx.defaultTab)}</span>
<span class="probe-loan">{ctx.loan.id}</span>
<span class="probe-mode">{ctx.mode}</span>
<!-- What a person types stays in a page for as long as the page is mounted -->
<input class="probe-typed" />

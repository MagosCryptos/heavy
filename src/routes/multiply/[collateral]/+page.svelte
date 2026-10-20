<script lang="ts">
	import { page } from '$app/state';
	import { findBranch } from '#lib/internals/protocol/deployment.js';
	import MultiplyForm from './MultiplyForm.svelte';

	// SvelteKit reuses the page when only the collateral changes. Keying the
	// form by its branch remounts it, so nothing that belongs to one branch (the
	// chosen delegate, the risk acknowledgment, a leverage factor another
	// branch can't reach) follows the user to the next.
	const branchId = $derived(findBranch(page.params.collateral?.toUpperCase() ?? 'ETH')?.id ?? 0);
</script>

{#key branchId}
	<MultiplyForm />
{/key}

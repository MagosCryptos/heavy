<script lang="ts">
	import { goto } from '$app/navigation';
	import { resolve } from '$app/paths';
	import { page } from '$app/state';
	import { getLoanContext } from './+layout.svelte';

	// Open the loan's default tab: Leverage for a multiply position, else
	// Update Loan. The layout renders this page only once a live loan is
	// loaded. Keep the ?coll=..&trove=.. selector, so a deep link or a reload
	// of /loan doesn't drop to the first trove.
	const ctx = getLoanContext();
	let redirected = false;

	$effect(() => {
		const tab = ctx.defaultTab;
		if (tab === null || redirected) return;
		redirected = true;
		goto(resolve(`loan/${tab}/`) + page.url.search, { replace: true });
	});
</script>

<p>Redirecting...</p>

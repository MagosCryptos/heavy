<script lang="ts">
	import { goto } from '$app/navigation';
	import { resolve } from '$app/paths';
	import { page } from '$app/state';
	import { onMount } from 'svelte';

	// Redirect to colldebt tab by default, preserving the ?coll=..&trove=..
	// selector so a deep link / reload of /loan doesn't drop to the first trove.
	onMount(() => {
		goto(resolve('/loan/colldebt') + page.url.search, { replaceState: true });
	});
</script>

<p>Redirecting...</p>

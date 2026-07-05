<script lang="ts">
	import { goto } from '$app/navigation';
	import { resolve } from '$app/paths';
	import { onMount } from 'svelte';

	// Redirect to colldebt tab by default
	onMount(() => {
		goto(resolve('/loan/colldebt'), { replaceState: true });
	});
</script>

<p>Redirecting...</p>

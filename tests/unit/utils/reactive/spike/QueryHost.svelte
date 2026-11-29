<script lang="ts">
	// SPIKE: a component that creates a query, as a page would
	import { createQuery } from '@tanstack/svelte-query';
	import { queryClient } from '#lib/utils/reactive/spike/derivedQuery.svelte.js';

	let { queryKey, load }: { queryKey: unknown[]; load: () => Promise<number> } = $props();
	const query = createQuery(
		() => ({ queryKey, queryFn: load, refetchInterval: 1_000, staleTime: 0 }),
		() => queryClient
	);
</script>

<p>{query.data ?? '—'}</p>

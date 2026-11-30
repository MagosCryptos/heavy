<script lang="ts">
	// A store's figure shown by markup alone, as a page shows it: the only
	// reader is the template's effect, which reads the store's getter
	let { store }: { store: { readonly figure: unknown } } = $props();
</script>

<p>{store.figure}</p>

<script lang="ts">
	// A state object's figure shown by markup alone, as a page shows it: the only
	// reader is the template's effect, which reads the state object's getter
	let { stateObject }: { stateObject: { readonly figure: unknown } } = $props();
</script>

<p>{stateObject.figure}</p>

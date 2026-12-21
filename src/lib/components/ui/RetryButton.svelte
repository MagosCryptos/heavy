<script lang="ts">
	import Button from './Button.svelte';

	// The Retry of an alert over what couldn't be read. The alert stays while
	// it is read again, on its own or for a press, and the button says that it
	// is: a spinner in the alert's place would come and go with every try.
	interface Props {
		/** What failed is being read again */
		retrying: boolean;
		onclick: () => void;
	}

	let { retrying, onclick }: Props = $props();
</script>

<Button variant="secondary" size="sm" disabled={retrying} {onclick}>
	{retrying ? 'Retrying…' : 'Retry'}
</Button>

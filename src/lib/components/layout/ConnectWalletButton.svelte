<script lang="ts">
	import { wallet } from '#lib/stores/index.js';
	import { Button } from '#lib/components/ui/index.js';

	// Stands where a form's submit button goes until a wallet is connected
	let { size = 'lg' }: { size?: 'sm' | 'md' | 'lg' } = $props();
</script>

<Button type="button" variant="primary" {size} onclick={() => wallet.connect()}>
	Connect Wallet
</Button>

<script lang="ts">
	import { Alert, Button, Input, Modal } from '#lib/components/ui/index.js';
	import { onSharedGatewayPath } from '#lib/utils/gatewayPath.js';
	import { dataSources } from '#lib/state/index.js';
	import { DataSourcesForm } from '#lib/state/sources/dataSourcesForm.svelte.js';
	import { RPC_OVERRIDE_PROVIDERS } from '../../../config/rpcAllowList.js';

	const form = new DataSourcesForm();
	// Another site on a shared gateway path could write what is saved here, so it is not used
	const sharedPath = onSharedGatewayPath();

	function cancel() {
		dataSources.open = false;
		form.reset();
	}

	function save(e: Event) {
		e.preventDefault();
		return form.save();
	}
</script>

<Modal bind:open={dataSources.open} title="Data Sources" onclose={() => form.reset()}>
	<form class="data-sources" onsubmit={save}>
		<p class="intro">
			The app reads the chain through its RPC and lists positions from a subgraph. If either is
			failing, or you'd rather use your own, enter its URL here. It's kept in this browser.
		</p>
		{#if sharedPath}
			<Alert variant="warning" title="Not available on this address">
				This copy is served from a shared IPFS gateway path, where other sites could change what's
				saved here. Open it from a subdomain gateway or its own domain to use your own RPC or
				subgraph.
			</Alert>
		{/if}
		<Alert variant="warning" title="Only use an RPC you trust">
			Everything the app shows comes through the RPC: balances, prices, quotes and fees, and the
			check run before each transaction. A malicious RPC can show false figures and make a harmful
			transaction look safe.
		</Alert>

		<div class="field">
			<Input
				label="RPC URL"
				placeholder="https://…"
				bind:value={form.rpcText}
				error={form.rpcError}
			/>
			<p class="hint">
				{dataSources.rpcOverride
					? `Using your RPC. The app's is on ${form.defaultRpcHost}.`
					: `Using the app's RPC, on ${form.defaultRpcHost}.`}
				{#if !form.anyHost}
					Yours can be from {RPC_OVERRIDE_PROVIDERS}.
				{/if}
			</p>
		</div>

		<div class="field">
			<Input
				label="Subgraph URL"
				placeholder="https://…"
				bind:value={form.subgraphText}
				error={form.subgraphError}
			/>
			<p class="hint">
				{dataSources.subgraphOverride ? 'Using your subgraph.' : "Using the app's subgraph."}
				{#if !form.anyHost && form.subgraphOrigin}
					Yours has to be the app’s subgraph on {form.subgraphOrigin}, with your own key.
				{/if}
			</p>
		</div>

		<p class="hint">Leave a field empty to go back to the app's own.</p>

		<div class="actions">
			<Button type="button" variant="secondary" onclick={cancel}>Cancel</Button>
			<Button
				type="submit"
				variant="primary"
				disabled={form.checking || sharedPath || (!form.rpcChanged && !form.subgraphChanged)}
			>
				{form.checking ? 'Checking…' : form.onlyClearing ? 'Reset & Reload' : 'Save & Reload'}
			</Button>
		</div>
	</form>
</Modal>

<style>
	.data-sources {
		display: flex;
		flex-direction: column;
		gap: var(--space-16);
	}

	.intro {
		margin: 0;
		color: var(--color-content-alt);
		font-size: var(--text-sm);
	}

	.field {
		display: flex;
		flex-direction: column;
		gap: var(--space-4);
	}

	.hint {
		margin: 0;
		font-size: var(--text-sm);
		color: var(--color-content-alt);
		overflow-wrap: anywhere;
	}

	.actions {
		display: flex;
		justify-content: flex-end;
		gap: var(--space-8);
		flex-wrap: wrap;
	}
</style>

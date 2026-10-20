<script lang="ts">
	import { Alert, Button, Input, Modal } from '#lib/components/ui/index.js';
	import { onSharedGatewayPath } from '#lib/utils/gatewayPath.js';
	import { dataSources } from '#lib/stores/index.js';
	import { CHAIN_CONFIG, DEFAULT_RPC_URL } from '#lib/internals/web3/env.js';
	import {
		ANY_HOST,
		checkRpcUrl,
		checkSubgraphUrl,
		configuredSubgraphOrigin,
		reloadPage,
		verifyRpc,
		verifySubgraph,
		writeDataSources
	} from '#lib/internals/web3/dataSourceOverride.js';
	import { RPC_OVERRIDE_PROVIDERS } from '../../../config/rpcAllowList.js';

	let rpcText = $state(dataSources.rpcOverride ?? '');
	let subgraphText = $state(dataSources.subgraphOverride ?? '');
	let rpcError = $state('');
	let subgraphError = $state('');
	let checking = $state(false);
	// Another site on a shared gateway path could write what is saved here, so it is not used
	const sharedPath = onSharedGatewayPath();

	// Hosts only: the URLs can carry API keys
	const defaultRpcHost = (() => {
		try {
			return new URL(DEFAULT_RPC_URL).host;
		} catch {
			return 'the app’s host';
		}
	})();
	const subgraphOrigin = configuredSubgraphOrigin();

	const rpc = $derived(rpcText.trim());
	const subgraph = $derived(subgraphText.trim());
	const rpcChanged = $derived(rpc !== (dataSources.rpcOverride ?? ''));
	const subgraphChanged = $derived(subgraph !== (dataSources.subgraphOverride ?? ''));
	const onlyClearing = $derived(
		(rpcChanged || subgraphChanged) && !(rpcChanged && rpc) && !(subgraphChanged && subgraph)
	);

	function reset() {
		rpcText = dataSources.rpcOverride ?? '';
		subgraphText = dataSources.subgraphOverride ?? '';
		rpcError = '';
		subgraphError = '';
	}

	function cancel() {
		dataSources.open = false;
		reset();
	}

	async function save(e: Event) {
		e.preventDefault();
		rpcError = '';
		subgraphError = '';

		const rpcCheck = rpc ? checkRpcUrl(rpc) : null;
		const subgraphCheck = subgraph ? checkSubgraphUrl(subgraph) : null;
		if (rpcCheck && !rpcCheck.ok) rpcError = rpcCheck.error;
		if (subgraphCheck && !subgraphCheck.ok) subgraphError = subgraphCheck.error;
		if (rpcCheck?.ok === false || subgraphCheck?.ok === false) return;
		const rpcUrl = rpcCheck?.ok ? rpcCheck.url : null;
		const subgraphUrl = subgraphCheck?.ok ? subgraphCheck.url : null;

		checking = true;
		try {
			const [rpcProblem, subgraphProblem] = await Promise.all([
				rpcUrl && rpcChanged ? verifyRpc(rpcUrl, CHAIN_CONFIG.id) : null,
				subgraphUrl && subgraphChanged ? verifySubgraph(subgraphUrl) : null
			]);
			rpcError = rpcProblem ?? '';
			subgraphError = subgraphProblem ?? '';
			if (rpcProblem || subgraphProblem) return;

			writeDataSources({ rpc: rpcUrl, subgraph: subgraphUrl });
			reloadPage();
		} finally {
			checking = false;
		}
	}
</script>

<Modal bind:open={dataSources.open} title="Data Sources" onclose={reset}>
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
			<Input label="RPC URL" placeholder="https://…" bind:value={rpcText} error={rpcError} />
			<p class="hint">
				{dataSources.rpcOverride
					? `Using your RPC. The app's is on ${defaultRpcHost}.`
					: `Using the app's RPC, on ${defaultRpcHost}.`}
				{#if !ANY_HOST}
					Yours can be from {RPC_OVERRIDE_PROVIDERS}.
				{/if}
			</p>
		</div>

		<div class="field">
			<Input
				label="Subgraph URL"
				placeholder="https://…"
				bind:value={subgraphText}
				error={subgraphError}
			/>
			<p class="hint">
				{dataSources.subgraphOverride ? 'Using your subgraph.' : "Using the app's subgraph."}
				{#if !ANY_HOST && subgraphOrigin}
					Yours has to be the app’s subgraph on {subgraphOrigin}, with your own key.
				{/if}
			</p>
		</div>

		<p class="hint">Leave a field empty to go back to the app's own.</p>

		<div class="actions">
			<Button type="button" variant="secondary" onclick={cancel}>Cancel</Button>
			<Button
				type="submit"
				variant="primary"
				disabled={checking || sharedPath || (!rpcChanged && !subgraphChanged)}
			>
				{checking ? 'Checking…' : onlyClearing ? 'Reset & Reload' : 'Save & Reload'}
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

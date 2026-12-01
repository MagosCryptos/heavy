<script lang="ts">
	import '../app.css';
	import { AppShell, FramedNotice } from '#lib/components/layout/index.js';
	import { onMount } from 'svelte';
	import { isFramed } from '#lib/utils/frame.js';
	import { wallet, rpcHealth, chainHead, dataSources, governance } from '#lib/state/index.js';
	import { configure } from '#lib/web3state/index.js';
	import { WEB3STATE_TIMINGS } from '#lib/utils/timing.js';
	import { FLOW_SETTINGS } from '#lib/state/transactions/flowSettings.js';
	import { CHAIN_SETTINGS } from '#lib/state/sources/chainSettings.js';

	let { children } = $props();

	// The web3state layer reads at the app's pace, on the app's chain, and is
	// told what every flow of the app shares (who signs, how a failure is
	// said): before anything is shown, or sent
	configure({ ...WEB3STATE_TIMINGS, chain: CHAIN_SETTINGS, flows: FLOW_SETTINGS });

	// Inside another site's frame the app could be overlaid for clickjacking,
	// so it shows only a link out, and starts nothing
	const framed = isFramed();

	// Initialize Web3 on mount (browser only)
	onMount(() => {
		if (framed) return;

		// Reconnect a remembered wallet; AppKit itself loads on demand
		wallet.start();

		// Prices, pool stats and the branch status monitors read themselves
		// while something shows them: the banners do, on every page
		const stopRpcHealth = rpcHealth.startAutoRefresh();
		// The latest block, pushed over the RPC's WebSocket, for the footer
		const stopChainHead = chainHead.start();
		// A stored RPC for another chain or far behind is dropped, and the page reloads
		dataSources.verifyStoredRpc();
		const stopGovClock = governance.startClock(); // once a block, so voting power and the epoch countdown follow the chain

		return () => {
			stopRpcHealth();
			stopChainHead();
			stopGovClock();
		};
	});
</script>

<!-- Each page's Screen names the tab; a second <title> here would come first in
     the document and win -->
{#if framed}
	<FramedNotice />
{:else}
	<AppShell>
		{@render children()}
	</AppShell>
{/if}

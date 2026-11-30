<script lang="ts">
	import '../app.css';
	import { AppShell, FramedNotice } from '#lib/components/layout/index.js';
	import { onMount } from 'svelte';
	import { isFramed } from '#lib/utils/frame.js';
	import {
		wallet,
		rpcHealth,
		chainHead,
		dataSources,
		governance,
		watchAccountData
	} from '#lib/stores/index.js';

	let { children } = $props();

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
		// Drop the previous account's loans, deposits and stake on a switch or
		// disconnect, before any page shows them for the new one
		const stopAccountData = watchAccountData();

		return () => {
			stopRpcHealth();
			stopChainHead();
			stopGovClock();
			stopAccountData();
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

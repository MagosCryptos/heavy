<script lang="ts">
	import '../app.css';
	import { AppShell, FramedNotice } from '#lib/components/layout/index.js';
	import { onMount } from 'svelte';
	import { isFramed } from '#lib/utils/frame.js';
	import {
		wallet,
		prices,
		pools,
		shutdown,
		safetyMode,
		rpcHealth,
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

		// Start fetching prices, pool stats, and branch status monitors
		const stopPrices = prices.startAutoRefresh(30000); // 30 seconds
		const stopPools = pools.startAutoRefresh(60000); // 60 seconds
		const stopShutdown = shutdown.startAutoRefresh(12000); // 12 seconds, upstream parity
		const stopSafetyMode = safetyMode.startAutoRefresh(30000); // 30 seconds
		const stopRpcHealth = rpcHealth.startAutoRefresh(10000); // 10 seconds, upstream parity
		// A stored RPC for another chain or far behind is dropped, and the page reloads
		dataSources.verifyStoredRpc();
		const stopGovClock = governance.startClock(); // 1s tick so voting power stays live
		// Drop the previous account's loans, deposits and stake on a switch or
		// disconnect, before any page shows them for the new one
		const stopAccountData = watchAccountData();

		return () => {
			stopPrices();
			stopPools();
			stopShutdown();
			stopSafetyMode();
			stopRpcHealth();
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

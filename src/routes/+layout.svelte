<script lang="ts">
	import '../app.css';
	import favicon from '#lib/assets/favicon.svg';
	import { AppShell } from '#lib/components/layout/index.js';
	import { onMount } from 'svelte';

	// Initialize Web3 - this imports and runs AppKit setup
	import { getAppKit } from '#lib/web3/appkit.js';
	import { prices, pools, shutdown, safetyMode, rpcHealth, governance } from '#lib/stores/index.js';

	let { children } = $props();

	// Initialize Web3 on mount (browser only)
	onMount(() => {
		// Initialize AppKit for wallet connection
		getAppKit();

		// Start fetching prices, pool stats, and branch status monitors
		const stopPrices = prices.startAutoRefresh(30000); // 30 seconds
		const stopPools = pools.startAutoRefresh(60000); // 60 seconds
		const stopShutdown = shutdown.startAutoRefresh(12000); // 12 seconds, upstream parity
		const stopSafetyMode = safetyMode.startAutoRefresh(30000); // 30 seconds
		const stopRpcHealth = rpcHealth.startAutoRefresh(10000); // 10 seconds, upstream parity
		const stopGovClock = governance.startClock(); // 1s tick so voting power stays live

		return () => {
			stopPrices();
			stopPools();
			stopShutdown();
			stopSafetyMode();
			stopRpcHealth();
			stopGovClock();
		};
	});
</script>

<svelte:head>
	<link rel="icon" href={favicon} />
	<title>MagosCryptos - Liquity V2</title>
</svelte:head>

<AppShell>
	{@render children()}
</AppShell>

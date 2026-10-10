<script lang="ts">
	import type { Snippet } from 'svelte';
	import TopBar from './TopBar.svelte';
	import BottomBar from './BottomBar.svelte';
	import {
		IpfsPathBanner,
		RpcDownBanner,
		SubgraphDownBanner,
		SafetyModeBanner,
		ShutdownModeBanner
	} from '#lib/components/banners/index.js';
	import { TxModal } from '#lib/components/transactions/index.js';

	interface Props {
		children: Snippet;
	}

	let { children }: Props = $props();
</script>

<div class="app-shell">
	<!-- Global status banners; each renders nothing while inactive.
	     The IPFS path warning first, since it is about connecting at all;
	     then RPC-down: it is the most fundamental failure -->
	<IpfsPathBanner />
	<RpcDownBanner />
	<SubgraphDownBanner />
	<SafetyModeBanner />
	<ShutdownModeBanner />
	<TopBar />
	<div class="main">
		{@render children()}
	</div>
	<BottomBar />
	<!-- One modal for the whole app: a flow keeps running when the user
	     navigates, Back included, so it has to stay on screen wherever they go -->
	<TxModal />
</div>

<style>
	.app-shell {
		min-height: 100vh;
		display: flex;
		flex-direction: column;
	}

	.main {
		flex: 1;
		background-color: var(--color-surface-secondary);
	}
</style>

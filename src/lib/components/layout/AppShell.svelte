<script lang="ts">
	import type { Snippet } from 'svelte';
	import TopBar from './TopBar.svelte';
	import BottomBar from './BottomBar.svelte';
	import {
		IpfsPathBanner,
		RpcDownBanner,
		SubgraphDownBanner,
		OracleFailureBanner,
		SafetyModeBanner,
		ShutdownModeBanner,
		V1StakingBanner,
		V1StabilityPoolBanner,
		LegacyPositionsBanner
	} from '#lib/components/banners/index.js';
	import { TxModal } from '#lib/components/transactions/index.js';
	import DataSourcesModal from './DataSourcesModal.svelte';
	import AboutModal from './AboutModal.svelte';
	import { dataSources } from '#lib/stores/index.js';

	interface Props {
		children: Snippet;
	}

	let { children }: Props = $props();

	let aboutOpen = $state(false);
</script>

<div class="app-shell">
	<!-- Global status banners; each renders nothing while inactive.
	     The IPFS path warning first, since it is about connecting at all;
	     then RPC-down: it is the most fundamental failure. Then what the
	     account still holds in Liquity V1 and V2-Legacy, in upstream's order -->
	<IpfsPathBanner />
	<RpcDownBanner />
	<V1StakingBanner />
	<V1StabilityPoolBanner />
	<LegacyPositionsBanner />
	<SubgraphDownBanner />
	<OracleFailureBanner />
	<SafetyModeBanner />
	<ShutdownModeBanner />
	<TopBar />
	<div class="main">
		{@render children()}
	</div>
	<!-- On phones too, above the fixed bottom bar. The data sources are
	     changed from the About modal (and from the RPC-down banner) -->
	<footer class="app-footer">
		<button type="button" class="footer-link" onclick={() => (aboutOpen = true)}>
			About
			{#if dataSources.isCustom}
				<span class="custom-badge">custom data sources</span>
			{/if}
		</button>
	</footer>
	<BottomBar />
	<!-- One modal for the whole app: a flow keeps running when the user
	     navigates, Back included, so it has to stay on screen wherever they go -->
	<TxModal />
	<AboutModal bind:open={aboutOpen} />
	<DataSourcesModal />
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

	.app-footer {
		display: flex;
		justify-content: center;
		padding: var(--space-16);
		background-color: var(--color-surface-secondary);
		border-top: 1px solid var(--color-border);
	}

	/* Clear of the fixed bottom bar */
	@media (max-width: 768px) {
		.app-footer {
			padding-bottom: calc(var(--space-16) + 80px);
		}
	}

	.footer-link {
		display: inline-flex;
		align-items: center;
		gap: var(--space-8);
		padding: var(--space-4) var(--space-8);
		font-size: var(--text-sm);
		color: var(--color-content-alt);
		background: none;
		border: none;
		border-radius: var(--radius-md);
		cursor: pointer;
	}

	.footer-link:hover {
		color: var(--color-content);
	}

	.custom-badge {
		padding: 0 var(--space-8);
		font-size: var(--text-xs);
		font-weight: var(--weight-medium);
		color: var(--color-warning-text);
		background-color: var(--color-warning-bg);
		border-radius: var(--radius-md);
	}
</style>

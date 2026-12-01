<script lang="ts">
	import type { Snippet } from 'svelte';
	import TopBar from './TopBar.svelte';
	import BottomBar from './BottomBar.svelte';
	import {
		IpfsPathBanner,
		RpcDownBanner,
		RpcOverrideDroppedBanner,
		SubgraphDownBanner,
		OracleFailureBanner,
		SafetyModeBanner,
		ShutdownModeBanner,
		V1StakingBanner,
		V1StabilityPoolBanner,
		LegacyPositionsBanner,
		WaitingTransactionsBanner
	} from '#lib/components/banners/index.js';
	import { TxModal } from '#lib/components/transactions/index.js';
	import DataSourcesModal from './DataSourcesModal.svelte';
	import AboutModal from './AboutModal.svelte';
	import { chainHead, dataSources } from '#lib/state/index.js';
	import { getBlockExplorerUrl } from '#lib/state/deployment/explorer.js';
	import { FlowContext, setFlowContext } from '#lib/state/transactions/index.js';

	interface Props {
		children: Snippet;
	}

	let { children }: Props = $props();

	// The flow on screen, for the modal below and for whatever page starts one
	setFlowContext(new FlowContext());

	let aboutOpen = $state(false);

	// Focus the page's <main> (each Screen's) without a history entry or the
	// router's own focus reset; the href is the fallback
	function skipToContent(e: MouseEvent) {
		const main = document.getElementById('main-content');
		if (!main) return;
		e.preventDefault();
		main.focus();
	}
</script>

<div class="app-shell">
	<!-- First in the tab order: past the banners and the top bar, to the page -->
	<a class="skip-link" href="#main-content" onclick={skipToContent}>Skip to content</a>
	<!-- Global status banners; each renders nothing while inactive.
	     The IPFS path warning first, since it is about connecting at all;
	     then RPC-down: it is the most fundamental failure. Then the account's
	     transactions still waiting to be mined, which a new one would queue
	     behind, and what it still holds in Liquity V1 and V2-Legacy, in
	     upstream's order -->
	<IpfsPathBanner />
	<RpcDownBanner />
	<RpcOverrideDroppedBanner />
	<WaitingTransactionsBanner />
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
		<!-- Pushed by the RPC over its WebSocket as each block lands; hidden
		     while the subscription is down -->
		{#if chainHead.blockNumber !== null}
			<a
				class="footer-link block-number"
				href={getBlockExplorerUrl(chainHead.blockNumber)}
				target="_blank"
				rel="noopener noreferrer"
				title="The latest block, as the RPC pushed it"
			>
				Block {chainHead.blockNumber.toLocaleString('en-US')}
			</a>
		{/if}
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

	/* Off screen until it takes focus */
	.skip-link {
		position: fixed;
		top: var(--space-8);
		left: var(--space-8);
		z-index: calc(var(--z-modal) + 1);
		padding: var(--space-8) var(--space-16);
		font-weight: var(--weight-medium);
		color: white;
		background-color: var(--color-primary-active);
		border-radius: var(--radius-md);
		transform: translateY(-200%);
	}

	.skip-link:focus {
		transform: none;
		text-decoration: none;
	}

	.main {
		flex: 1;
		background-color: var(--color-surface-secondary);
	}

	.app-footer {
		display: flex;
		flex-wrap: wrap;
		justify-content: center;
		gap: var(--space-8);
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

	.block-number {
		font-variant-numeric: tabular-nums;
		text-decoration: none;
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

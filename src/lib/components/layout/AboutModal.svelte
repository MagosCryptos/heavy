<script lang="ts">
	import { Button, Modal } from '#lib/components/ui/index.js';
	import { dataSources } from '#lib/stores/index.js';
	import {
		aboutEnvironment,
		contractsCommitUrl,
		type ConfigValue
	} from '#lib/models/facts/environment.js';
	import { getAddressExplorerUrl } from '#lib/models/facts/explorer.js';
	import type { Address } from '#lib/types/index.js';

	interface Props {
		open?: boolean;
	}

	let { open = $bindable(false) }: Props = $props();

	// Read once: the build's settings don't change, and a new data source
	// reloads the page
	const env = aboutEnvironment();
	const contractTables = [
		{ title: 'Liquity V2 contracts', contracts: env.contracts },
		...env.branches.map((branch) => ({
			title: `Branch contracts: ${branch.symbol}`,
			contracts: branch.contracts
		}))
	];

	let copied = $state(false);
	let copyTimer: ReturnType<typeof setTimeout> | undefined;

	async function copyEnvironment() {
		try {
			await navigator.clipboard.writeText(JSON.stringify(env, null, 2));
			copied = true;
			clearTimeout(copyTimer);
			copyTimer = setTimeout(() => (copied = false), 2000);
		} catch (error) {
			// Denied permission or an insecure context: don't claim it worked
			console.error('Failed to copy the build environment:', error);
		}
	}

	function changeDataSources() {
		open = false;
		dataSources.openModal();
	}

	function shown(value: ConfigValue): string {
		if (value === true) return 'On';
		if (value === false) return 'Off';
		return value ?? 'Not set';
	}
</script>

{#snippet contractRows(contracts: Record<string, Address>)}
	{#each Object.entries(contracts) as [name, address] (name)}
		<div class="row">
			<dt>{name}</dt>
			<dd class="mono">
				<a href={getAddressExplorerUrl(address)} target="_blank" rel="noopener noreferrer">
					{address}
				</a>
			</dd>
		</div>
	{/each}
{/snippet}

<Modal bind:open title="About Heavy">
	<div class="about">
		<section>
			<h3 class="section-title">About this version</h3>
			<dl class="table">
				<div class="row">
					<dt>Version</dt>
					<dd class="mono">v{env.version}</dd>
				</div>
				<div class="row">
					<dt>Commit (app)</dt>
					<dd class="mono">{env.appCommit ?? 'Unknown'}</dd>
				</div>
				<div class="row">
					<dt>Commit (contracts)</dt>
					<dd class="mono">
						{#if env.contractsCommit}
							<a
								href={contractsCommitUrl(env.contractsCommit)}
								target="_blank"
								rel="noopener noreferrer"
							>
								{env.contractsCommit.slice(0, 8)}
							</a>
						{:else}
							Unknown
						{/if}
					</dd>
				</div>
				<div class="row">
					<dt>Chain</dt>
					<dd>{env.chain.name} ({env.chain.id})</dd>
				</div>
				<div class="row">
					<dt>Explorer</dt>
					<dd class="mono">{env.chain.explorer ?? 'Not set'}</dd>
				</div>
				<div class="row">
					<dt>Price data</dt>
					<dd>Chainlink, through Liquity's PriceFeed</dd>
				</div>
			</dl>
		</section>

		<section>
			<h3 class="section-title">Data sources</h3>
			<dl class="table">
				<div class="row">
					<dt>RPC</dt>
					<dd class="mono">
						{env.dataSources.rpc ?? 'Not set'}
						{#if env.dataSources.customRpc}<span class="badge">yours</span>{/if}
					</dd>
				</div>
				<div class="row">
					<dt>Subgraph</dt>
					<dd class="mono">
						{env.dataSources.subgraph ?? 'Not set'}
						{#if env.dataSources.customSubgraph}<span class="badge">yours</span>{/if}
					</dd>
				</div>
			</dl>
			<div class="section-actions">
				<Button variant="secondary" size="sm" onclick={changeDataSources}>
					Change data sources
				</Button>
			</div>
		</section>

		<section>
			<h3 class="section-title">Where your address goes</h3>
			<p class="note">
				Once you connect a wallet, or look up an account, these services are sent its address. There
				is no server of ours in between.
			</p>
			<ul class="recipients">
				{#each env.addressRecipients as recipient (recipient.name)}
					<li>
						<span class="recipient-name">{recipient.name}</span>
						<span class="mono">{recipient.origin}</span>
						<span class="recipient-what">{recipient.what}</span>
					</li>
				{/each}
			</ul>
		</section>

		<section>
			<div class="section-head">
				<h3 class="section-title">Build environment</h3>
				<Button variant="secondary" size="sm" onclick={copyEnvironment}>
					{copied ? 'Copied' : 'Copy'}
				</Button>
			</div>
			<p class="note">Addresses and URLs are shown by host only: the full URLs carry API keys.</p>
			<dl class="table">
				<div class="table-title">Config</div>
				{#each Object.entries(env.config) as [name, value] (name)}
					<div class="row">
						<dt>{name}</dt>
						<dd class="mono" class:unset={value === null || value === false}>{shown(value)}</dd>
					</div>
				{/each}
			</dl>
			{#each contractTables as table (table.title)}
				<dl class="table">
					<div class="table-title">{table.title}</div>
					{@render contractRows(table.contracts)}
				</dl>
			{/each}
		</section>
	</div>
</Modal>

<style>
	.about {
		display: flex;
		flex-direction: column;
		gap: var(--space-24);
	}

	section {
		display: flex;
		flex-direction: column;
		gap: var(--space-12);
	}

	.section-head {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: var(--space-8);
	}

	.section-title {
		margin: 0;
		font-size: var(--text-base);
		font-weight: var(--weight-semibold);
	}

	.section-actions {
		display: flex;
		justify-content: flex-end;
	}

	.recipients {
		display: flex;
		flex-direction: column;
		gap: var(--space-8);
		margin: 0;
		padding: 0;
		list-style: none;
		font-size: var(--text-sm);
	}

	.recipients li {
		display: flex;
		flex-wrap: wrap;
		gap: var(--space-4) var(--space-8);
		overflow-wrap: anywhere;
	}

	.recipient-name {
		font-weight: var(--weight-medium);
	}

	.recipient-what {
		flex-basis: 100%;
		color: var(--color-content-alt);
	}

	.note {
		margin: 0;
		font-size: var(--text-sm);
		color: var(--color-content-alt);
	}

	.table {
		margin: 0;
		padding: 0 var(--space-12);
		background-color: var(--color-surface-secondary);
		border: 1px solid var(--color-border);
		border-radius: var(--radius-md);
	}

	.table-title {
		padding: var(--space-8) 0;
		font-size: var(--text-sm);
		color: var(--color-content-alt);
	}

	.row {
		display: flex;
		flex-wrap: wrap;
		justify-content: space-between;
		gap: var(--space-4) var(--space-12);
		padding: var(--space-8) 0;
		font-size: var(--text-sm);
		border-top: 1px solid var(--color-border);
	}

	.table > .row:first-child {
		border-top: none;
	}

	dt {
		color: var(--color-content-alt);
	}

	dd {
		margin: 0;
		min-width: 0;
		text-align: right;
		overflow-wrap: anywhere;
	}

	.mono {
		font-family: var(--font-mono);
		font-size: var(--text-xs);
	}

	.unset {
		color: var(--color-content-alt);
	}

	.badge {
		margin-left: var(--space-4);
		padding: 0 var(--space-8);
		font-family: var(--font-sans);
		font-weight: var(--weight-medium);
		color: var(--color-warning-text);
		background-color: var(--color-warning-bg);
		border-radius: var(--radius-md);
	}

	a {
		color: var(--color-primary);
	}
</style>

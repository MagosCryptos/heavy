<script lang="ts">
	import type { SvelteSet } from 'svelte/reactivity';
	import { Button, Checkbox } from '#lib/components/ui/index.js';
	import { Amount } from '#lib/components/display/index.js';
	import {
		sortByRedeemableValue,
		shortenTroveId,
		URGENT_REDEMPTION_TROVES_PER_PAGE,
		type TroveWithICR
	} from '#lib/transactions/index.js';
	import { formatEther } from 'viem';

	interface Props {
		troves: TroveWithICR[];
		price: bigint;
		symbol: string;
		/** The picked trove ids, owned by the page and edited here in place. */
		selected: SvelteSet<bigint>;
	}

	let { troves, price, symbol, selected }: Props = $props();

	const sorted = $derived(sortByRedeemableValue(troves, price));

	let page = $state(0);
	const pageCount = $derived(
		Math.max(1, Math.ceil(sorted.length / URGENT_REDEMPTION_TROVES_PER_PAGE))
	);
	const safePage = $derived(Math.min(page, pageCount - 1));
	const pageTroves = $derived(
		sorted.slice(
			safePage * URGENT_REDEMPTION_TROVES_PER_PAGE,
			(safePage + 1) * URGENT_REDEMPTION_TROVES_PER_PAGE
		)
	);

	const selectedTroves = $derived(sorted.filter((t) => selected.has(t.troveId)));
	const totalDebt = $derived(selectedTroves.reduce((sum, t) => sum + t.debt, 0n));
	const totalColl = $derived(selectedTroves.reduce((sum, t) => sum + t.coll, 0n));

	function toggle(troveId: bigint) {
		if (selected.has(troveId)) selected.delete(troveId);
		else selected.add(troveId);
	}

	function selectPage() {
		for (const trove of pageTroves) selected.add(trove.troveId);
	}

	function clearSelection() {
		selected.clear();
	}
</script>

<div class="trove-selection">
	<div class="selection-bar">
		<span class="selection-totals">
			{selectedTroves.length} selected
			{#if selectedTroves.length > 0}
				· <Amount value={Number(formatEther(totalDebt))} decimals={2} /> BOLD debt · <Amount
					value={Number(formatEther(totalColl))}
					decimals={4}
				/>
				{symbol}
			{/if}
		</span>
		<div class="selection-actions">
			<Button variant="secondary" size="sm" onclick={selectPage}>Select all on page</Button>
			<Button variant="secondary" size="sm" onclick={clearSelection}>Clear selection</Button>
		</div>
	</div>

	<div class="table-scroll">
		<table>
			<thead>
				<tr>
					<th><span class="visually-hidden">Select</span></th>
					<th>Trove</th>
					<th>Collateral</th>
					<th>Debt</th>
					<th>ICR</th>
				</tr>
			</thead>
			<tbody>
				{#each pageTroves as trove (trove.troveId)}
					<tr class:selected={selected.has(trove.troveId)} onclick={() => toggle(trove.troveId)}>
						<td onclick={(e) => e.stopPropagation()}>
							<Checkbox
								checked={selected.has(trove.troveId)}
								ariaLabel="Select trove {shortenTroveId(trove.troveId)}"
								onchange={() => toggle(trove.troveId)}
							/>
						</td>
						<td class="trove-id" title={`0x${trove.troveId.toString(16).padStart(64, '0')}`}>
							{shortenTroveId(trove.troveId)}
						</td>
						<td><Amount value={Number(formatEther(trove.coll))} decimals={4} /> {symbol}</td>
						<td><Amount value={Number(formatEther(trove.debt))} decimals={2} /> BOLD</td>
						<td><Amount value={Number(trove.icr) / 1e16} decimals={1} suffix="%" /></td>
					</tr>
				{:else}
					<tr>
						<td colspan="5" class="empty">No redeemable troves</td>
					</tr>
				{/each}
			</tbody>
		</table>
	</div>

	{#if pageCount > 1}
		<div class="pagination">
			<Button
				variant="secondary"
				size="sm"
				disabled={safePage === 0}
				onclick={() => (page = safePage - 1)}
			>
				Previous
			</Button>
			<span class="page-info">Page {safePage + 1} of {pageCount}</span>
			<Button
				variant="secondary"
				size="sm"
				disabled={safePage >= pageCount - 1}
				onclick={() => (page = safePage + 1)}
			>
				Next
			</Button>
		</div>
	{/if}
</div>

<style>
	.trove-selection {
		display: flex;
		flex-direction: column;
		gap: var(--space-12);
	}

	.selection-bar {
		display: flex;
		justify-content: space-between;
		align-items: center;
		gap: var(--space-12);
		flex-wrap: wrap;
	}

	.selection-totals {
		font-size: var(--text-sm);
		color: var(--color-content-alt);
	}

	.selection-actions {
		display: flex;
		gap: var(--space-8);
	}

	.table-scroll {
		overflow-x: auto;
		border: 1px solid var(--color-border);
		border-radius: var(--radius-md);
	}

	table {
		width: 100%;
		border-collapse: collapse;
		font-size: var(--text-sm);
	}

	th,
	td {
		padding: var(--space-8) var(--space-12);
		text-align: left;
		white-space: nowrap;
	}

	thead th {
		color: var(--color-content-alt);
		font-weight: var(--weight-medium);
		border-bottom: 1px solid var(--color-border);
	}

	tbody tr {
		cursor: pointer;
	}

	tbody tr:hover {
		background-color: var(--color-surface-secondary);
	}

	tbody tr.selected {
		background-color: var(--color-surface-secondary);
	}

	.trove-id {
		font-family: var(--font-mono);
	}

	.empty {
		text-align: center;
		color: var(--color-content-alt);
		cursor: default;
	}

	.pagination {
		display: flex;
		justify-content: space-between;
		align-items: center;
	}

	.page-info {
		font-size: var(--text-sm);
		color: var(--color-content-alt);
	}
</style>

<script lang="ts">
	import Alert from '#lib/components/ui/Alert.svelte';
	import Checkbox from '#lib/components/ui/Checkbox.svelte';
	import Amount from '#lib/components/display/Amount.svelte';
	import { swapRate, type SwapCheck } from '#lib/state/loans/swapCheck.svelte.js';

	type Props = {
		/** The form's check of its quote against the oracle */
		check: SwapCheck;
		/** The collateral's symbol */
		symbol: string;
		/** What the user can do instead, said after the figures */
		advice: string;
	};

	let { check, symbol, advice }: Props = $props();

	const swap = $derived(check.judged);
</script>

<!--
	What a leverage swap gives up against the oracle, said in figures once it is
	worth calling out, with the acceptance a swap that gives up more asks for.
	The form's check holds the acceptance: it is of the loss it was ticked at.
	Once the oracle has failed nothing tells what a sale gives up: the user is
	given the price it is made at to compare with the market, and says they did.
-->
{#if swap?.level === 'unknown'}
	<div class="swap-loss">
		<Alert variant="warning" title="Compare this sale with the market">
			The {symbol} oracle has failed, so there is no current price to check this sale against. It sells
			<Amount value={swap.collateral} decimals={4} suffix={' ' + symbol} /> for at least
			<Amount value={swap.bold} decimals={2} suffix=" BOLD" />:
			<Amount value={swapRate(swap)} decimals={2} suffix=" BOLD" /> for each. If {symbol} trades well
			over that, this sale gives the difference away.
			{advice}
		</Alert>
		<div class="acceptance">
			<Checkbox
				checked={check.accepted}
				label="I have compared this sale with the market and want to proceed"
				onchange={(accepted) => check.accept(accepted)}
			/>
		</div>
	</div>
{:else if swap && swap.level !== 'fair'}
	<div class="swap-loss">
		<Alert
			variant={swap.level === 'severe' ? 'error' : 'warning'}
			title={swap.sells ? 'Sold under the oracle price' : 'Bought over the oracle price'}
		>
			{#if swap.sells}
				This swap sells
				<Amount value={swap.collateral} decimals={4} suffix={' ' + symbol} />, worth
				<Amount value={swap.oracleValue} prefix="$" decimals={2} /> at the oracle price, for at least
				<Amount value={swap.bold} decimals={2} suffix=" BOLD" />:
				<Amount value={swap.loss} units={16} decimals={2} suffix="%" /> less, counting BOLD at $1 as the
				protocol does.
			{:else}
				This swap pays up to
				<Amount value={swap.bold} decimals={2} suffix=" BOLD" /> for
				<Amount value={swap.collateral} decimals={4} suffix={' ' + symbol} />, worth
				<Amount value={swap.oracleValue} prefix="$" decimals={2} /> at the oracle price:
				<Amount value={swap.loss} units={16} decimals={2} suffix="%" /> more, counting BOLD at $1 as the
				protocol does.
			{/if}
			{advice}
		</Alert>
		{#if swap.level === 'severe'}
			<div class="acceptance">
				<Checkbox
					checked={check.accepted}
					label="I understand what this swap gives up and want to proceed"
					onchange={(accepted) => check.accept(accepted)}
				/>
			</div>
		{/if}
	</div>
{/if}

<style>
	.swap-loss {
		display: flex;
		flex-direction: column;
		gap: var(--space-16);
	}

	.acceptance {
		padding: var(--space-12);
		background: var(--color-surface);
		border-radius: var(--radius-md);
		border: 1px solid var(--color-warning);
	}
</style>

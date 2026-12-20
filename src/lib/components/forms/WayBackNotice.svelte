<script lang="ts">
	import Alert from '#lib/components/ui/Alert.svelte';
	import Amount from '#lib/components/display/Amount.svelte';
	import type { judgeWayBack } from '#lib/state/loans/swapCheck.svelte.js';

	type Props = {
		/** The form's judgement of selling back the collateral its swap buys */
		wayBack: ReturnType<typeof judgeWayBack>;
		/** The collateral's symbol */
		symbol: string;
	};

	let { wayBack, symbol }: Props = $props();
</script>

<!--
	Said before a leveraged position is opened or levered up, when the collateral
	its swap buys could not be sold back near its oracle value now: such a loan
	holds no BOLD, and is left by that sale. It warns and holds nothing back.
-->
{#if wayBack?.level === 'severe'}
	<Alert variant="warning" title="Hard to sell back right now">
		A leveraged position holds no BOLD: it is left by selling collateral through this exchange
		(lowering the leverage, or closing from collateral), unless its debt is repaid with BOLD from
		elsewhere.
		{#if wayBack.bold === 0n}
			Right now the exchange can't fill a sale of the
			<Amount value={wayBack.collateral} decimals={4} suffix={' ' + symbol} /> this swap buys at all.
		{:else}
			Right now the exchange would pay
			<Amount value={wayBack.bold} decimals={2} suffix=" BOLD" /> for the
			<Amount value={wayBack.collateral} decimals={4} suffix={' ' + symbol} /> this swap buys, worth
			<Amount value={wayBack.oracleValue} prefix="$" decimals={2} /> at the oracle price:
			<Amount value={wayBack.loss} units={16} decimals={2} suffix="%" /> less.
		{/if}
	</Alert>
{/if}

<script lang="ts">
	// Sets the leverage from a liquidation price, as upstream's leverage field
	// does. While focused, what is typed sets the leverage (clamped to the
	// slider's range, rounded to its 0.1 steps); otherwise the field shows the
	// liquidation price of the position as previewed.
	import { parseDecimal, toFloat } from '#lib/utils/decimal.js';
	import {
		getLeverageFactorFromLiquidationPrice,
		roundLeverageFactor
	} from '#lib/internals/protocol/leverage.js';

	interface Props {
		/** The previewed position's liquidation price; null without a price */
		liquidationPrice: number | null;
		/** The collateral price; null when unknown, which disables the field */
		collPrice: number | null;
		minCollRatio: number;
		minLeverage: number;
		maxLeverage: number;
		onleverage: (leverage: number) => void;
		disabled?: boolean;
	}

	let {
		liquidationPrice,
		collPrice,
		minCollRatio,
		minLeverage,
		maxLeverage,
		onleverage,
		disabled = false
	}: Props = $props();

	const inputId = $props.id();
	let focused = $state(false);
	let typed = $state('');

	const shown = $derived(
		focused ? typed : liquidationPrice === null ? '' : liquidationPrice.toFixed(2)
	);

	function handleInput(event: Event) {
		typed = (event.currentTarget as HTMLInputElement).value;
		const parsed = parseDecimal(typed);
		if (parsed === null || parsed === 0n || collPrice === null) return;
		// A price no leverage reaches asks for the most there is
		const leverage =
			getLeverageFactorFromLiquidationPrice(toFloat(parsed), collPrice, minCollRatio) ??
			maxLeverage;
		onleverage(roundLeverageFactor(Math.min(Math.max(leverage, minLeverage), maxLeverage)));
	}
</script>

<div class="liquidation-price">
	<label class="label" for={inputId}>Or set a liquidation price</label>
	<div class="field">
		<span class="prefix">$</span>
		<input
			id={inputId}
			class="input"
			type="text"
			inputmode="decimal"
			autocomplete="off"
			placeholder="—"
			value={shown}
			disabled={disabled || collPrice === null}
			onfocus={() => {
				focused = true;
				typed = shown;
			}}
			onblur={() => (focused = false)}
			oninput={handleInput}
		/>
	</div>
</div>

<style>
	.liquidation-price {
		display: flex;
		flex-direction: column;
		gap: var(--space-4);
	}

	.label {
		font-size: var(--text-sm);
		font-weight: var(--weight-medium);
		color: var(--color-content);
	}

	.field {
		display: flex;
		align-items: center;
		gap: var(--space-8);
		padding: var(--space-12) var(--space-16);
		background-color: var(--color-surface);
		border: 1px solid var(--color-border);
		border-radius: var(--radius-md);
		transition: border-color var(--transition-fast);
	}

	.field:focus-within {
		border-color: var(--color-primary);
		box-shadow: 0 0 0 1px var(--color-primary);
	}

	.prefix {
		color: var(--color-content-alt);
	}

	.input {
		flex: 1;
		min-width: 0;
		font-size: var(--text-base);
		color: var(--color-content);
		background: none;
		border: none;
		outline: none;
	}

	.input::placeholder {
		color: var(--color-content-alt2);
	}

	.input:disabled {
		cursor: not-allowed;
		opacity: 0.7;
	}
</style>

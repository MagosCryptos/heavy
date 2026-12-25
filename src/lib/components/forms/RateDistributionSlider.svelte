<script lang="ts">
	import { parseRatePercent, toFloat } from '#lib/utils/decimal.js';
	import { protocolStats } from '#lib/state/index.js';
	import type { BranchId } from '#lib/types/index.js';

	interface Props {
		value?: string;
		branchId: BranchId;
		disabled?: boolean;
		// Current redemption risk, used to colour the handle.
		risk?: 'low' | 'medium' | 'high' | null;
		onchange?: (value: string) => void;
	}

	let {
		value = $bindable(''),
		branchId,
		disabled = false,
		risk = null,
		onchange
	}: Props = $props();

	// The slider covers the rates from 0.5% to 25% in steps of 0.1 (the field
	// beside it takes up to 250%)
	const min = 0.5;
	const max = 25;
	const step = 0.1;

	// Debt distribution across rate brackets, ascending by rate.
	const bars = $derived(protocolStats.getRateChartData(branchId) ?? []);
	const maxDebt = $derived(bars.reduce((m, b) => (b.debt > m ? b.debt : m), 0n));

	// Where a touch or pen is held, not yet the rate: a swipe that starts on the
	// slider to scroll the page would otherwise have set it where it landed
	let pending = $state<number | null>(null);

	const currentRate = $derived.by(() => {
		if (pending !== null) return pending;
		const rate = parseRatePercent(value);
		if (rate === null) return min;
		return Math.min(max, Math.max(min, toFloat(rate, 16)));
	});
	const handlePct = $derived(((currentRate - min) / (max - min)) * 100);

	function barX(rate: number): number {
		return Math.min(100, Math.max(0, ((rate - min) / (max - min)) * 100));
	}
	function barHeight(debt: bigint): number {
		if (maxDebt === 0n) return 0;
		return (Number(debt) / Number(maxDebt)) * 100;
	}

	let track: HTMLDivElement;
	let dragging = $state(false);

	function rateFromClientX(clientX: number): number {
		const rect = track.getBoundingClientRect();
		const frac = rect.width > 0 ? Math.min(1, Math.max(0, (clientX - rect.left) / rect.width)) : 0;
		const snapped = Math.round((min + frac * (max - min)) / step) * step;
		return Math.min(max, Math.max(min, snapped));
	}

	function commit(rate: number) {
		value = rate.toFixed(1);
		onchange?.(value);
	}

	// A mouse sets the rate as it goes. A touch (or pen) only previews it and
	// sets it on release: the browser takes a vertical swipe for scrolling
	// (touch-action: pan-y) and cancels the pointer, which drops the preview.
	function move(e: PointerEvent) {
		const rate = rateFromClientX(e.clientX);
		if (e.pointerType === 'mouse') commit(rate);
		else pending = Number(rate.toFixed(1));
	}

	function onPointerDown(e: PointerEvent) {
		if (disabled) return;
		dragging = true;
		track.setPointerCapture(e.pointerId);
		move(e);
	}
	function onPointerMove(e: PointerEvent) {
		if (!dragging || disabled) return;
		move(e);
	}
	function onPointerUp(e: PointerEvent) {
		dragging = false;
		if (pending !== null) commit(pending);
		pending = null;
		if (track.hasPointerCapture(e.pointerId)) track.releasePointerCapture(e.pointerId);
	}
	function onPointerCancel() {
		dragging = false;
		pending = null;
	}
	function onKeydown(e: KeyboardEvent) {
		if (disabled) return;
		let next: number | null = null;
		if (e.key === 'ArrowLeft' || e.key === 'ArrowDown') next = currentRate - step;
		else if (e.key === 'ArrowRight' || e.key === 'ArrowUp') next = currentRate + step;
		else if (e.key === 'Home') next = min;
		else if (e.key === 'End') next = max;
		if (next !== null) {
			e.preventDefault();
			commit(Math.min(max, Math.max(min, next)));
		}
	}
</script>

<div
	class={['rate-slider', { disabled }]}
	bind:this={track}
	role="slider"
	tabindex={disabled ? -1 : 0}
	aria-label="Interest rate"
	aria-valuemin={min}
	aria-valuemax={max}
	aria-valuenow={currentRate}
	aria-valuetext="{currentRate.toFixed(1)}%"
	aria-disabled={disabled}
	onpointerdown={onPointerDown}
	onpointermove={onPointerMove}
	onpointerup={onPointerUp}
	onpointercancel={onPointerCancel}
	onkeydown={onKeydown}
>
	<svg class="chart" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
		<defs>
			<!-- Redemptions consume the lowest rates first, so low rates (left) are
			     higher risk than high rates (right). -->
			<linearGradient id="rate-risk-gradient" x1="0" y1="0" x2="1" y2="0">
				<stop offset="0%" stop-color="var(--color-negative)" stop-opacity="0.28" />
				<stop offset="45%" stop-color="var(--color-warning)" stop-opacity="0.22" />
				<stop offset="100%" stop-color="var(--color-positive)" stop-opacity="0.22" />
			</linearGradient>
		</defs>
		<rect x="0" y="0" width="100" height="100" fill="url(#rate-risk-gradient)" />
		{#each bars as bar (bar.rate)}
			<rect
				class="bar"
				x={barX(bar.rate)}
				y={100 - barHeight(bar.debt)}
				width="1.2"
				height={barHeight(bar.debt)}
			/>
		{/each}
	</svg>
	<div class="handle {risk ?? ''}" style="left: {handlePct}%"></div>
</div>

<style>
	.rate-slider {
		position: relative;
		height: 56px;
		width: 100%;
		border-radius: var(--radius-md);
		overflow: hidden;
		cursor: pointer;
		/* A vertical swipe scrolls the page; only a sideways drag moves the handle */
		touch-action: pan-y;
		background-color: var(--color-surface-secondary);
		border: 1px solid var(--color-border);
	}

	.rate-slider:focus-visible {
		outline: 2px solid var(--color-accent-line);
		outline-offset: 2px;
	}

	.rate-slider.disabled {
		opacity: 0.6;
		cursor: not-allowed;
	}

	.chart {
		display: block;
		width: 100%;
		height: 100%;
	}

	.bar {
		fill: var(--color-content-alt);
		opacity: 0.55;
	}

	.handle {
		position: absolute;
		top: 0;
		bottom: 0;
		width: 2px;
		transform: translateX(-1px);
		background-color: var(--color-accent-line);
		pointer-events: none;
	}

	.handle::after {
		content: '';
		position: absolute;
		top: 50%;
		left: 50%;
		width: 12px;
		height: 12px;
		border-radius: 50%;
		corner-shape: round;
		transform: translate(-50%, -50%);
		background-color: var(--color-accent-line);
		border: 2px solid var(--color-surface);
		box-shadow: var(--shadow-sm);
	}

	.handle.low,
	.handle.low::after {
		background-color: var(--color-positive);
	}
	.handle.medium,
	.handle.medium::after {
		background-color: var(--color-warning);
	}
	.handle.high,
	.handle.high::after {
		background-color: var(--color-negative);
	}
</style>

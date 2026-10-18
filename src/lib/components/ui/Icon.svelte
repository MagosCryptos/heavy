<script lang="ts" module>
	export type IconName =
		| 'warning'
		| 'info'
		| 'shield-check'
		| 'close'
		| 'chevron-down'
		| 'dashboard'
		| 'borrow'
		| 'multiply'
		| 'earn'
		| 'stake'
		| 'redeem'
		| 'account';
</script>

<script lang="ts">
	// The inline icons the banners, the navigation and the dialogs each drew by
	// hand, 21 of them in 14 files. They are decoration: the words beside them
	// say the same.

	interface Props {
		name: IconName;
		/** Width and height in px */
		size?: number;
	}

	let { name, size = 16 }: Props = $props();

	// The status icons are drawn with round ends; the navigation ones, and the
	// chevron, were drawn with square ones
	const rounded = $derived(name === 'warning' || name === 'info' || name === 'shield-check');
	const box = $derived(name === 'chevron-down' ? 20 : 24);
</script>

<svg
	xmlns="http://www.w3.org/2000/svg"
	width={size}
	height={size}
	viewBox="0 0 {box} {box}"
	fill="none"
	stroke="currentColor"
	stroke-width="2"
	stroke-linecap={rounded ? 'round' : undefined}
	stroke-linejoin={rounded ? 'round' : undefined}
	aria-hidden="true"
>
	{#if name === 'warning'}
		<path d="m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3Z" />
		<path d="M12 9v4" />
		<path d="M12 17h.01" />
	{:else if name === 'info'}
		<circle cx="12" cy="12" r="10" />
		<path d="M12 16v-4" />
		<path d="M12 8h.01" />
	{:else if name === 'shield-check'}
		<path
			d="M20 13c0 5-3.5 7.5-7.66 8.95a1 1 0 0 1-.67-.01C7.5 20.5 4 18 4 13V6a1 1 0 0 1 1-1c2 0 4.5-1.2 6.24-2.72a1.17 1.17 0 0 1 1.52 0C14.51 3.81 17 5 19 5a1 1 0 0 1 1 1z"
		/>
		<path d="m9 12 2 2 4-4" />
	{:else if name === 'close'}
		<line x1="18" y1="6" x2="6" y2="18" />
		<line x1="6" y1="6" x2="18" y2="18" />
	{:else if name === 'chevron-down'}
		<polyline points="5,8 10,13 15,8" />
	{:else if name === 'dashboard'}
		<rect x="3" y="3" width="7" height="7" rx="1" />
		<rect x="14" y="3" width="7" height="7" rx="1" />
		<rect x="3" y="14" width="7" height="7" rx="1" />
		<rect x="14" y="14" width="7" height="7" rx="1" />
	{:else if name === 'borrow'}
		<circle cx="12" cy="12" r="9" />
		<line x1="12" y1="8" x2="12" y2="16" />
		<line x1="8" y1="12" x2="16" y2="12" />
	{:else if name === 'multiply'}
		<polygon points="12 2 2 7 12 12 22 7 12 2" />
		<polyline points="2 17 12 22 22 17" />
		<polyline points="2 12 12 17 22 12" />
	{:else if name === 'earn'}
		<polyline points="22,7 13.5,15.5 8.5,10.5 2,17" />
		<polyline points="16,7 22,7 22,13" />
	{:else if name === 'stake'}
		<rect x="3" y="11" width="18" height="10" rx="2" />
		<path d="M7 11V7a5 5 0 0 1 10 0v4" />
	{:else if name === 'redeem'}
		<polyline points="17 1 21 5 17 9" />
		<path d="M3 11V9a4 4 0 0 1 4-4h14" />
		<polyline points="7 23 3 19 7 15" />
		<path d="M21 13v2a4 4 0 0 1-4 4H3" />
	{:else if name === 'account'}
		<circle cx="12" cy="8" r="4" />
		<path d="M4 20c0-4 4-6 8-6s8 2 8 6" />
	{/if}
</svg>

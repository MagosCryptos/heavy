<script lang="ts">
	import type { Snippet } from 'svelte';

	interface Props {
		open?: boolean;
		title?: string;
		onclose?: () => void;
		/** When false, the modal cannot be closed via X, Escape, or backdrop. */
		dismissible?: boolean;
		children: Snippet;
	}

	let {
		open = $bindable(false),
		title = '',
		onclose,
		dismissible = true,
		children
	}: Props = $props();

	const titleId = $props.id();

	let modalEl = $state<HTMLElement>();
	let backdropEl = $state<HTMLElement>();
	let previouslyFocused: HTMLElement | null = null;

	// aria-modal alone doesn't stop the page behind from being clicked, focused
	// or read. While open, everything outside the modal is made inert: each
	// ancestor's other children, up to <body>. The modal isn't moved, so it
	// can stay where it is in the component tree. Elements that were already
	// inert are left as they were.
	function makeOutsideInert(el: HTMLElement): () => void {
		const changed: Element[] = [];
		for (let node: Element = el; node.parentElement && node !== document.body;) {
			const parent: Element = node.parentElement;
			for (const sibling of parent.children) {
				if (sibling === node || sibling.hasAttribute('inert')) continue;
				if (sibling.tagName === 'SCRIPT' || sibling.tagName === 'STYLE') continue;
				// AppKit's own modal lives in <body>; the wallet UI stays usable
				if (/^(W3M|APPKIT)-/.test(sibling.tagName)) continue;
				sibling.setAttribute('inert', '');
				changed.push(sibling);
			}
			node = parent;
		}
		return () => changed.forEach((sibling) => sibling.removeAttribute('inert'));
	}

	// Move focus into the dialog on open and restore it to the trigger on close,
	// so keyboard/screen-reader users aren't stranded behind the modal. One
	// effect, so the page stops being inert before focus goes back to it: an
	// inert element can't take focus.
	$effect(() => {
		if (!open) return;
		previouslyFocused = document.activeElement as HTMLElement | null;
		const restoreOutside = backdropEl ? makeOutsideInert(backdropEl) : () => {};
		modalEl?.focus();
		return () => {
			restoreOutside();
			previouslyFocused?.focus?.();
		};
	});

	function handleClose() {
		// Blocked while a transaction is mid-flight so a broadcast tx can't be
		// dismissed (which would lose its hash and enable a duplicate submit).
		if (!dismissible) return;
		open = false;
		onclose?.();
	}

	// A drag that starts in the dialog (selecting the text of a field, say) and
	// ends on the backdrop gets its click on the backdrop, the nearest element
	// holding both ends. It closed the modal and lost what was typed in it.
	let pressStartedInDialog = false;

	function handleBackdropPress(e: MouseEvent) {
		pressStartedInDialog = e.target !== e.currentTarget;
	}

	function handleBackdropClick(e: MouseEvent) {
		const fromDialog = pressStartedInDialog;
		pressStartedInDialog = false;
		if (e.target === e.currentTarget && !fromDialog) {
			handleClose();
		}
	}

	function handleKeydown(e: KeyboardEvent) {
		if (!open) return;

		if (e.key === 'Escape') {
			handleClose();
			return;
		}

		// Trap Tab focus within the dialog.
		if (e.key === 'Tab' && modalEl) {
			const focusables = modalEl.querySelectorAll<HTMLElement>(
				'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'
			);
			if (focusables.length === 0) {
				e.preventDefault();
				modalEl.focus();
				return;
			}
			const first = focusables[0];
			const last = focusables[focusables.length - 1];
			const active = document.activeElement as HTMLElement | null;
			// `active` may be the tabindex="-1" dialog container itself (the initial
			// focus target) — not in `focusables` — so wrap on either boundary AND
			// whenever focus isn't inside the list, closing the backward-escape gap.
			const withinList = active ? Array.prototype.includes.call(focusables, active) : false;
			if (e.shiftKey && (active === first || !withinList)) {
				e.preventDefault();
				last.focus();
			} else if (!e.shiftKey && (active === last || !withinList)) {
				e.preventDefault();
				first.focus();
			}
		}
	}
</script>

<svelte:window onkeydown={handleKeydown} />

{#if open}
	<!-- Backdrop is decorative; accessible dismissal is the close button + Escape -->
	<div
		class="modal-backdrop"
		bind:this={backdropEl}
		onmousedown={handleBackdropPress}
		onclick={handleBackdropClick}
		role="presentation"
	>
		<div
			class="modal"
			bind:this={modalEl}
			role="dialog"
			aria-modal="true"
			aria-labelledby={title ? titleId : undefined}
			tabindex="-1"
		>
			<div class="modal-header">
				{#if title}
					<h2 id={titleId} class="modal-title">{title}</h2>
				{/if}
				{#if dismissible}
					<button type="button" class="close-button" onclick={handleClose} aria-label="Close modal">
						<svg
							width="24"
							height="24"
							viewBox="0 0 24 24"
							fill="none"
							stroke="currentColor"
							stroke-width="2"
						>
							<line x1="18" y1="6" x2="6" y2="18" />
							<line x1="6" y1="6" x2="18" y2="18" />
						</svg>
					</button>
				{/if}
			</div>
			<div class="modal-content">
				{@render children()}
			</div>
		</div>
	</div>
{/if}

<style>
	.modal-backdrop {
		position: fixed;
		inset: 0;
		display: flex;
		align-items: center;
		justify-content: center;
		background-color: rgba(0, 0, 0, 0.5);
		z-index: var(--z-modal);
		padding: var(--space-16);
	}

	.modal {
		background-color: var(--color-surface);
		border-radius: var(--radius-lg);
		box-shadow: var(--shadow-lg);
		max-width: 500px;
		width: 100%;
		max-height: 90vh;
		overflow: hidden;
		display: flex;
		flex-direction: column;
	}

	.modal:focus {
		outline: none;
	}

	.modal-header {
		display: flex;
		align-items: center;
		justify-content: space-between;
		padding: var(--space-16) var(--space-24);
		border-bottom: 1px solid var(--color-border);
	}

	.modal-title {
		font-size: var(--text-xl);
		font-weight: var(--weight-semibold);
		margin: 0;
	}

	.close-button {
		display: flex;
		align-items: center;
		justify-content: center;
		width: 32px;
		height: 32px;
		color: var(--color-content-alt);
		border-radius: var(--radius-sm);
		transition: all var(--transition-fast);
	}

	.close-button:hover {
		background-color: var(--color-surface-secondary);
		color: var(--color-content);
	}

	.modal-content {
		padding: var(--space-24);
		overflow-y: auto;
	}
</style>

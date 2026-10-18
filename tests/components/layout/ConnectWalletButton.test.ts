import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { mount, unmount } from 'svelte';

/** Stands in for a form's submit button until a wallet is connected */

const wallet = vi.hoisted(() => ({ connect: vi.fn() }));
vi.mock('#lib/stores/index.js', () => ({ wallet }));

const { default: ConnectWalletButton } =
	await import('#lib/components/layout/ConnectWalletButton.svelte');

let target: HTMLDivElement;
let component: ReturnType<typeof mount>;

function render(props: Record<string, unknown> = {}) {
	component = mount(ConnectWalletButton, { target, props });
	return target.querySelector('button')!;
}

describe('ConnectWalletButton', () => {
	beforeEach(() => {
		wallet.connect.mockClear();
		target = document.createElement('div');
		document.body.appendChild(target);
	});

	afterEach(() => {
		unmount(component);
		target.remove();
	});

	it('connects the wallet when clicked', () => {
		render().click();

		expect(wallet.connect).toHaveBeenCalledTimes(1);
	});

	it('says what it does', () => {
		expect(render().textContent?.trim()).toBe('Connect Wallet');
	});

	// Inside a form a button with no type submits it
	it('does not submit the form it sits in', () => {
		expect(render().type).toBe('button');
	});

	it.each([
		[undefined, 'lg'],
		['md', 'md']
	])('is sized %s as %s', (size, expected) => {
		expect(render(size ? { size } : {}).classList.contains(expected)).toBe(true);
	});
});

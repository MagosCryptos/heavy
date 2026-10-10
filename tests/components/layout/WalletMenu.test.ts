import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { mount, unmount, flushSync, tick } from 'svelte';

/**
 * The address button in the top bar. A click on it used to disconnect the
 * wallet at once; it now opens a menu, and Disconnect is one of its items.
 */

const ADDRESS = '0x1234567890123456789012345678901234567890';
const wallet = vi.hoisted(() => ({
	address: '0x1234567890123456789012345678901234567890' as string | undefined,
	shortAddress: '0x1234...7890',
	formattedEthBalance: '1.2345',
	disconnectWallet: vi.fn()
}));
vi.mock('#lib/stores/index.js', () => ({ wallet }));

const { default: WalletMenu } = await import('#lib/components/layout/WalletMenu.svelte');

let target: HTMLDivElement;
let component: ReturnType<typeof mount>;

function trigger() {
	return target.querySelector<HTMLButtonElement>('.wallet-button')!;
}
function items() {
	return [...target.querySelectorAll<HTMLElement>('[role="menuitem"]')];
}
function key(el: Element, k: string) {
	el.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true }));
}
async function settle() {
	flushSync();
	await tick();
	flushSync();
}

describe('WalletMenu', () => {
	beforeEach(() => {
		wallet.disconnectWallet.mockClear();
		target = document.createElement('div');
		document.body.appendChild(target);
		component = mount(WalletMenu, { target });
	});

	afterEach(() => {
		unmount(component);
		target.remove();
	});

	it('opens a menu on click instead of disconnecting', async () => {
		expect(trigger().getAttribute('aria-haspopup')).toBe('menu');
		expect(trigger().getAttribute('aria-expanded')).toBe('false');

		trigger().click();
		await settle();

		expect(wallet.disconnectWallet).not.toHaveBeenCalled();
		expect(trigger().getAttribute('aria-expanded')).toBe('true');
		expect(items().map((i) => i.textContent?.trim())).toEqual([
			'Copy address',
			'View on explorer ↗',
			'Disconnect'
		]);
		expect(document.activeElement).toBe(items()[0]);
	});

	it('disconnects from the Disconnect item', async () => {
		trigger().click();
		await settle();

		items()[2]!.click();
		flushSync();

		expect(wallet.disconnectWallet).toHaveBeenCalledOnce();
		expect(target.querySelector('[role="menu"]')).toBeNull();
	});

	it('copies the full address', async () => {
		const writeText = vi.fn().mockResolvedValue(undefined);
		Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
		trigger().click();
		await settle();

		items()[0]!.click();
		await vi.waitFor(() => expect(items()[0]?.textContent?.trim()).toBe('Address copied'));
		expect(writeText).toHaveBeenCalledWith(ADDRESS);
	});

	it('links to the address on the explorer', async () => {
		trigger().click();
		await settle();

		const link = items()[1] as HTMLAnchorElement;
		expect(link.href).toBe(`https://etherscan.io/address/${ADDRESS}`);
		expect(link.target).toBe('_blank');
	});

	it('works from the keyboard', async () => {
		trigger().focus();
		key(trigger(), 'ArrowDown');
		await settle();
		expect(document.activeElement).toBe(items()[0]);

		key(items()[0]!, 'ArrowDown');
		expect(document.activeElement).toBe(items()[1]);
		key(items()[1]!, 'End');
		expect(document.activeElement).toBe(items()[2]);
		key(items()[2]!, 'ArrowDown');
		expect(document.activeElement).toBe(items()[0]);

		key(items()[0]!, 'Escape');
		flushSync();
		expect(target.querySelector('[role="menu"]')).toBeNull();
		expect(document.activeElement).toBe(trigger());
		expect(wallet.disconnectWallet).not.toHaveBeenCalled();
	});

	it('closes on a click elsewhere', async () => {
		trigger().click();
		await settle();

		document.body.click();
		flushSync();

		expect(target.querySelector('[role="menu"]')).toBeNull();
	});
});

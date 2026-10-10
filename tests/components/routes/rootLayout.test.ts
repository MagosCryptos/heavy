import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { mount, unmount, createRawSnippet, flushSync } from 'svelte';

/**
 * The root layout: in another site's frame it shows only a link out, so the
 * app can't be overlaid for clickjacking, and starts no wallet or polling.
 */

let framed = false;
const getAppKit = vi.fn();

vi.mock('#lib/utils/frame.js', () => ({ isFramed: () => framed }));
vi.mock('#lib/web3/appkit.js', async (importOriginal) => ({
	...(await importOriginal<typeof import('#lib/web3/appkit.js')>()),
	getAppKit: () => getAppKit()
}));

const page = createRawSnippet(() => ({ render: () => '<p class="page">Dashboard</p>' }));

async function render() {
	const stores = await import('#lib/stores/index.js');
	const stop = () => {};
	const starts = [
		vi.spyOn(stores.prices, 'startAutoRefresh').mockReturnValue(stop),
		vi.spyOn(stores.pools, 'startAutoRefresh').mockReturnValue(stop),
		vi.spyOn(stores.shutdown, 'startAutoRefresh').mockReturnValue(stop),
		vi.spyOn(stores.safetyMode, 'startAutoRefresh').mockReturnValue(stop),
		vi.spyOn(stores.rpcHealth, 'startAutoRefresh').mockReturnValue(stop),
		vi.spyOn(stores.governance, 'startClock').mockReturnValue(stop)
	];
	const { default: Layout } = await import('../../../src/routes/+layout.svelte');
	const target = document.createElement('div');
	const component = mount(Layout, { target, props: { children: page } });
	flushSync();
	return { target, component, starts };
}

describe('root layout', () => {
	beforeEach(() => {
		framed = false;
		getAppKit.mockClear();
	});

	afterEach(() => {
		vi.restoreAllMocks();
	});

	it('runs the app in its own tab', async () => {
		const { target, component, starts } = await render();

		expect(target.querySelector('.app-shell')).toBeTruthy();
		expect(target.querySelector('.page')).toBeTruthy();
		expect(target.querySelector('.framed-notice')).toBeNull();
		expect(getAppKit).toHaveBeenCalledOnce();
		for (const start of starts) expect(start).toHaveBeenCalled();

		unmount(component);
	});

	it('shows only a link out inside another site’s frame, and starts nothing', async () => {
		framed = true;
		const { target, component, starts } = await render();

		expect(target.querySelector('.app-shell')).toBeNull();
		expect(target.querySelector('.page')).toBeNull();
		const link = target.querySelector<HTMLAnchorElement>('.framed-notice a');
		expect(link?.getAttribute('href')).toBe(window.location.href);
		expect(link?.target).toBe('_blank');
		expect(getAppKit).not.toHaveBeenCalled();
		for (const start of starts) expect(start).not.toHaveBeenCalled();

		unmount(component);
	});
});

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { mount, unmount, createRawSnippet, flushSync } from 'svelte';
import { holdShellStores } from '../../mocks/heldStores.js';

/**
 * The root layout: in another site's frame it shows only a link out, so the
 * app can't be overlaid for clickjacking, and starts no wallet or polling.
 */

let framed = false;

vi.mock('#lib/utils/frame.js', () => ({ isFramed: () => framed }));

const page = createRawSnippet(() => ({ render: () => '<p class="page">Dashboard</p>' }));

async function render() {
	const stores = await import('#lib/stores/index.js');
	const stop = () => {};
	const starts = [
		// Reconnects a remembered wallet, loading AppKit
		vi.spyOn(stores.wallet, 'start').mockResolvedValue(),
		vi.spyOn(stores.rpcHealth, 'startAutoRefresh').mockReturnValue(stop),
		// Drops a stored RPC for another chain or far behind, and reloads
		vi.spyOn(stores.dataSources, 'verifyStoredRpc').mockResolvedValue(),
		vi.spyOn(stores.governance, 'startClock').mockReturnValue(stop)
	];
	// The shell's banners show these on every page: held, they are not read
	holdShellStores();
	const { default: Layout } = await import('../../../src/routes/+layout.svelte');
	const target = document.createElement('div');
	const component = mount(Layout, { target, props: { children: page } });
	flushSync();
	return { target, component, starts };
}

describe('root layout', () => {
	beforeEach(() => {
		framed = false;
	});

	afterEach(() => {
		vi.restoreAllMocks();
	});

	it('runs the app in its own tab', async () => {
		const { target, component, starts } = await render();

		expect(target.querySelector('.app-shell')).toBeTruthy();
		expect(target.querySelector('.page')).toBeTruthy();
		expect(target.querySelector('.framed-notice')).toBeNull();
		for (const start of starts) expect(start).toHaveBeenCalled();

		unmount(component);
	});

	// The layer holds none of the app's timings: the app passes them as it starts
	it('tells the query layer the app’s timings', async () => {
		const { config, configure } = await import('#lib/query/config.js');
		const { QUERY_TIMINGS } = await import('#lib/utils/timing.js');
		const untold = { blockTimeMs: 1, readTimeoutMs: 1, debounceMs: 1, retryDelay: () => 1 };
		configure(untold);

		const { component } = await render();

		expect(config).toMatchObject(QUERY_TIMINGS);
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
		for (const start of starts) expect(start).not.toHaveBeenCalled();

		unmount(component);
	});
});

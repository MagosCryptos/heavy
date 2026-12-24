import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { mount, unmount, createRawSnippet, flushSync } from 'svelte';
import { holdShellState } from '../../mocks/heldState.js';

/**
 * The root layout: in another site's frame it shows only a link out, so the
 * app can't be overlaid for clickjacking, and starts no wallet or polling.
 */

let framed = false;

vi.mock('#lib/utils/frame.js', () => ({ isFramed: () => framed }));

const page = createRawSnippet(() => ({ render: () => '<p class="page">Dashboard</p>' }));

async function render() {
	const state = await import('#lib/state/index.js');
	const stop = () => {};
	const starts = [
		// Reconnects a remembered wallet, loading AppKit
		vi.spyOn(state.wallet, 'start').mockResolvedValue(),
		vi.spyOn(state.rpcHealth, 'startAutoRefresh').mockReturnValue(stop),
		// Drops a stored RPC for another chain or far behind, and reloads
		vi.spyOn(state.dataSources, 'verifyStoredRpc').mockResolvedValue()
	];
	// The shell's banners show these on every page: held, they are not read
	holdShellState();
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
	it('tells the web3state layer the app’s timings', async () => {
		const { configure } = await import('#lib/web3state/index.js');
		const { settings: config } = await import('#lib/web3state/testing.svelte.js');
		const { WEB3STATE_TIMINGS } = await import('#lib/utils/timing.js');
		const untold = { blockTimeMs: 1, readTimeoutMs: 1, debounceMs: 1, retryDelay: () => 1 };
		configure(untold);

		const { component } = await render();

		expect(config).toMatchObject(WEB3STATE_TIMINGS);
		unmount(component);
	});

	// No reader hands the layer a config: every read, simulation and wait for
	// a receipt goes through the one it is told here
	it('tells the web3state layer the config the app reads through', async () => {
		const { configure } = await import('#lib/web3state/index.js');
		const { settings: config } = await import('#lib/web3state/testing.svelte.js');
		const { wagmiConfig } = await import('#lib/internals/web3/index.js');
		const told = config.wagmi;
		configure({ wagmi: null });

		const { component } = await render();

		expect(config.wagmi).toBe(wagmiConfig);
		unmount(component);
		configure({ wagmi: told });
	});

	// Every call and every value is kept under it, and sent to it
	it('tells the web3state layer the chain the build is made for', async () => {
		const { configure } = await import('#lib/web3state/index.js');
		const { settings: config } = await import('#lib/web3state/testing.svelte.js');
		const { CHAIN_SETTINGS } = await import('#lib/state/sources/chainSettings.js');
		const { PUBLIC_CHAIN_ID } = await import('$app/env/public');
		// The same chain, so what the shell shows stays held under it
		configure({ chain: { id: () => Number(PUBLIC_CHAIN_ID) } });

		const { component } = await render();

		expect(config.chain).toBe(CHAIN_SETTINGS);
		expect(config.chain.id()).toBe(Number(PUBLIC_CHAIN_ID));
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

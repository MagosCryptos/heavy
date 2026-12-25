import { afterEach, expect, vi } from 'vitest';
import type { Config } from '@wagmi/core';

// The library is told as the root layout tells it when the app starts, each
// time it is loaded: a test that resets the modules loads it anew, and that
// one is told too. What is replaced is the file that holds what it was told,
// not its index: Vitest keeps a replaced module through a reset, so an index
// kept would be one copy of the library and the test kit loaded after it
// another. The config is one no chain answers through: it holds a stand-in
// client for each chain, which the viem actions a test replaces are handed, or
// the test tells the library a config of its own (`configure({ wagmi })`)
vi.mock('web3state-svelte/testing/settings', async (importOriginal) => {
	const settings = await importOriginal<typeof import('web3state-svelte/testing/settings')>();
	const { WEB3STATE_TIMINGS } = await import('#lib/utils/timing.js');
	const { getTestClient } = await import('web3state-svelte/testing/stand-ins');
	settings.configure({
		...WEB3STATE_TIMINGS,
		wagmi: { chains: [], getClient: getTestClient } as unknown as Config
	});
	return settings;
});

// No test reads over the network: a `fetch` nobody replaced is refused, and
// fails the test that was running when it was called. A test that means to
// fetch stubs it (`vi.stubGlobal('fetch', …)`), and one that shows a real
// state object holds a value for it first (tests/mocks/heldState.ts)
const overTheNetwork: string[] = [];
globalThis.fetch = (input) => {
	const url = input instanceof Request ? input.url : String(input);
	overTheNetwork.push(`${url} (during "${expect.getState().currentTestName}")`);
	return Promise.reject(new Error(`A test read over the network: ${url}`));
};

// What a test read is not cached for the next test.
// Only that: the state objects live for the whole file, as for the life of a page.
// The layer is loaded here, not as this file is: loaded before a test file's
// mocks are made, what of it reaches the chain would keep the real viem
afterEach(async () => {
	const { emptyCache } = await import('web3state-svelte/testing');
	emptyCache();
	const fetched = overTheNetwork.splice(0);
	expect(fetched, 'read over the network').toEqual([]);
});

// Mock matchMedia for jsdom
Object.defineProperty(window, 'matchMedia', {
	writable: true,
	value: vi.fn().mockImplementation((query: string) => ({
		matches: false,
		media: query,
		onchange: null,
		addListener: vi.fn(),
		removeListener: vi.fn(),
		addEventListener: vi.fn(),
		removeEventListener: vi.fn(),
		dispatchEvent: vi.fn()
	}))
});

// Mock ResizeObserver
global.ResizeObserver = vi.fn().mockImplementation(() => ({
	observe: vi.fn(),
	unobserve: vi.fn(),
	disconnect: vi.fn()
}));

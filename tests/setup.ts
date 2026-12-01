import { afterEach, expect, vi } from 'vitest';
import { emptyCache } from '#lib/web3state/testing.svelte.js';
import { configure } from '#lib/web3state/config.js';
import { WEB3STATE_TIMINGS } from '#lib/utils/timing.js';

// As the root layout does when the app starts
configure(WEB3STATE_TIMINGS);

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
// Only that: the state objects live for the whole file, as for the life of a page
afterEach(() => {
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

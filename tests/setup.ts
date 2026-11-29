import { afterEach, vi } from 'vitest';
import { queryClient } from '#lib/utils/reactive/web3Query.svelte.js';

// A keyed value a test's resources read is not cached for the next test.
// Only those: the stores live for the whole file, as for the life of a page
afterEach(() => {
	queryClient.removeQueries({ queryKey: ['derived'] });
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

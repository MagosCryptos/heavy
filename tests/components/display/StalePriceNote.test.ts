import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mount, unmount } from 'svelte';
import StalePriceNote from '#lib/components/display/StalePriceNote.svelte';
import { holdPrices } from '../../mocks/heldStores.js';

/**
 * A price that isn't the oracle's current one (the lastGoodPrice fallback,
 * or the oracle flagged as failed) looked like any other on the loan and
 * borrow pages; only the dashboard said so.
 */

function reset() {
	holdPrices({ stale: { ETH: false, WSTETH: false, RETH: false } });
}

describe('StalePriceNote', () => {
	beforeEach(reset);
	afterEach(reset);

	it('says nothing about a fresh price', () => {
		const target = document.createElement('div');
		const component = mount(StalePriceNote, { target, props: { symbol: 'ETH' } });

		expect(target.textContent?.trim()).toBe('');
		unmount(component);
	});

	it('marks the price of the branch it is for, and only that one', () => {
		holdPrices({ stale: { ETH: false, WSTETH: true, RETH: false } });

		const target = document.createElement('div');
		const stale = mount(StalePriceNote, { target, props: { symbol: 'WSTETH' } });
		expect(target.textContent?.trim()).toBe('last recorded');
		expect(target.querySelector('.stale-price')?.getAttribute('title')).toContain(
			'last price the protocol recorded'
		);
		unmount(stale);

		const other = document.createElement('div');
		const fresh = mount(StalePriceNote, { target: other, props: { symbol: 'ETH' } });
		expect(other.textContent?.trim()).toBe('');
		unmount(fresh);
	});
});

import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mount, unmount } from 'svelte';
import OracleFailureBanner from '#lib/components/banners/OracleFailureBanner.svelte';
import { holdPrices, holdShutdown } from '../../mocks/heldStores.js';

/**
 * A branch's oracle failing shuts the branch down at the next transaction
 * that accepts the flag. Until then the app saw a "fresh" price and no
 * banner, while every borrowing write on the branch reverted with
 * NewOracleFailureDetected.
 */

function reset() {
	holdPrices({ oracleFailed: { ETH: false, WSTETH: false, RETH: false } });
	holdShutdown([]);
}

function mountBanner() {
	const target = document.createElement('div');
	const component = mount(OracleFailureBanner, { target });
	return { target, unmount: () => unmount(component) };
}

describe('OracleFailureBanner', () => {
	beforeEach(reset);
	afterEach(reset);

	it('is hidden while no oracle has failed', () => {
		const { target, unmount } = mountBanner();

		expect(target.querySelector('.info-banner')).toBeNull();
		unmount();
	});

	it('names the branch whose oracle failed, and what that means for borrowing', () => {
		holdPrices({ oracleFailed: { ETH: false, WSTETH: true, RETH: false } });

		const { target, unmount } = mountBanner();

		const text = target.querySelector('.info-banner')?.textContent?.replace(/\s+/g, ' ');
		expect(text).toContain('An oracle failure was detected on the WSTETH branch.');
		expect(text).toContain('last good price');
		expect(text).toContain('borrowing on it will fail until it is shut down');
		expect(target.querySelector('.link-label-mobile')?.textContent).toBe('Oracle failure');
		expect(target.querySelector('a.link')?.getAttribute('href')).toContain(
			'#what-is-shutdown-mode'
		);
		unmount();
	});

	it('names every branch that failed', () => {
		holdPrices({ oracleFailed: { ETH: true, WSTETH: false, RETH: true } });

		const { target, unmount } = mountBanner();

		const text = target.querySelector('.info-banner')?.textContent?.replace(/\s+/g, ' ');
		expect(text).toContain('An oracle failure was detected on the ETH, RETH branches.');
		unmount();
	});

	// The shutdown banner says it, and says more
	it('leaves a branch that is already shut down to the shutdown banner', () => {
		holdPrices({ oracleFailed: { ETH: true, WSTETH: false, RETH: false } });
		holdShutdown([{ branchId: 0, symbol: 'ETH', shutdownTime: 1750000000, isShutdown: true }]);

		const { target, unmount } = mountBanner();

		expect(target.querySelector('.info-banner')).toBeNull();
		unmount();
	});
});

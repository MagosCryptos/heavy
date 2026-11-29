import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import type { createReactiveWallet } from '../../mocks/reactiveWallet.svelte.js';

/** Upstream points out open V2-Legacy positions with a banner; Heavy didn't */

const A = '0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa' as const;
const B = '0xbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb' as const;

let wallet: ReturnType<typeof createReactiveWallet>;
let legacy: { refresh: ReturnType<typeof vi.fn>; hasAny: boolean };
let cleanup: (() => void) | null = null;

async function mountBanner() {
	const { mount, unmount, flushSync } = await import('svelte');
	const Banner = (await import('../../../src/lib/components/banners/LegacyPositionsBanner.svelte'))
		.default;
	const target = document.createElement('div');
	document.body.appendChild(target);
	const component = mount(Banner, { target });
	flushSync();
	cleanup = () => {
		unmount(component);
		target.remove();
		cleanup = null;
	};
	return { target, flushSync };
}

beforeEach(async () => {
	vi.resetModules();
	const { createReactiveWallet } = await import('../../mocks/reactiveWallet.svelte.js');
	wallet = createReactiveWallet(A);
	legacy = { refresh: vi.fn(), hasAny: false };
	vi.doMock('#lib/stores/index.js', () => ({ wallet, legacy }));
});

afterEach(() => {
	cleanup?.();
	vi.resetModules();
});

describe('LegacyPositionsBanner', () => {
	it('looks for legacy positions for the connected account, and again on a switch', async () => {
		const { flushSync } = await mountBanner();
		expect(legacy.refresh).toHaveBeenCalledWith(A);

		wallet.address = B;
		flushSync();
		expect(legacy.refresh).toHaveBeenLastCalledWith(B);
	});

	it('points to /legacy in place when the account has some', async () => {
		legacy.hasAny = true;
		const { target } = await mountBanner();

		expect(target.querySelector('.message')?.textContent?.trim()).toBe(
			'You still have open positions on Liquity V2-Legacy.'
		);
		const link = target.querySelector('a.link')!;
		expect(link.getAttribute('href')).toBe('/legacy/');
		expect(link.getAttribute('target')).toBeNull();
		expect(target.querySelector('.link-label-mobile')?.textContent).toBe(
			'Your Liquity V2-Legacy positions'
		);
	});

	it('stays hidden without legacy positions or a wallet', async () => {
		const { target } = await mountBanner();
		expect(target.querySelector('.info-banner')).toBeNull();
		cleanup?.();

		legacy.hasAny = true;
		wallet.address = undefined;
		const again = await mountBanner();
		expect(again.target.querySelector('.info-banner')).toBeNull();
	});
});

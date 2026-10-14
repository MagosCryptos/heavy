import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';

/**
 * The stability pool pages showed "—" and "Deposit" for a position that
 * couldn't be read, with nothing to say so and no way to ask again short of
 * reloading.
 */

let positions: { earnError: Error | null; fetchEarnPositions: ReturnType<typeof vi.fn> };
let wallet: { isConnected: boolean };
let cleanup: (() => void) | null = null;

async function mountNotice() {
	const { mount, unmount, flushSync } = await import('svelte');
	const Notice = (await import('#lib/components/earn/EarnPositionsError.svelte')).default;
	const target = document.createElement('div');
	document.body.appendChild(target);
	const component = mount(Notice, { target });
	flushSync();
	cleanup = () => {
		unmount(component);
		target.remove();
		cleanup = null;
	};
	return target;
}

beforeEach(() => {
	vi.resetModules();
	positions = { earnError: null, fetchEarnPositions: vi.fn() };
	wallet = { isConnected: true };
	vi.doMock('#lib/stores/index.js', () => ({ positions, wallet }));
});

afterEach(() => {
	cleanup?.();
	vi.resetModules();
});

describe('EarnPositionsError', () => {
	it('says nothing when the deposits were read', async () => {
		const target = await mountNotice();
		expect(target.textContent?.trim()).toBe('');
	});

	it('says the deposits couldn’t be loaded, and reads them again on Retry', async () => {
		positions.earnError = new Error('rpc down');
		const target = await mountNotice();

		expect(target.textContent).toContain('Couldn’t load your stability pool deposits');
		[...target.querySelectorAll('button')].find((b) => b.textContent?.trim() === 'Retry')!.click();

		expect(positions.fetchEarnPositions).toHaveBeenCalledTimes(1);
	});

	it('says nothing without a wallet, which has no deposits to read', async () => {
		positions.earnError = new Error('rpc down');
		wallet.isConnected = false;

		expect((await mountNotice()).textContent?.trim()).toBe('');
	});
});

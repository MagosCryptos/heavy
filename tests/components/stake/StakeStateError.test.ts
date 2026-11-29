import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';

/**
 * The stake hub, the stake form and the vote panel each said "Refresh the
 * page to try again" when the account's stake couldn't be read, and offered
 * nothing else.
 */

const ACCOUNT = '0x1111111111111111111111111111111111111111' as const;

let governance: { userStateError: Error | null; refreshUserState: ReturnType<typeof vi.fn> };
let cleanup: (() => void) | null = null;

async function mountNotice() {
	const { mount, unmount, flushSync } = await import('svelte');
	const Notice = (await import('#lib/components/stake/StakeStateError.svelte')).default;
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
	governance = { userStateError: null, refreshUserState: vi.fn() };
	vi.doMock('#lib/stores/index.js', () => ({
		governance,
		wallet: { address: ACCOUNT, isConnected: true }
	}));
});

afterEach(() => {
	cleanup?.();
	vi.resetModules();
});

describe('StakeStateError', () => {
	it('says nothing when the stake was read', async () => {
		expect((await mountNotice()).textContent?.trim()).toBe('');
	});

	it('says the stake couldn’t be loaded, and reads it again on Retry', async () => {
		governance.userStateError = new Error('rpc down');
		const target = await mountNotice();

		expect(target.textContent).toContain('Couldn’t load your staked LQTY.');
		expect(target.textContent).not.toContain('Refresh the page');
		[...target.querySelectorAll('button')].find((b) => b.textContent?.trim() === 'Retry')!.click();

		expect(governance.refreshUserState).toHaveBeenCalledWith(ACCOUNT);
	});
});

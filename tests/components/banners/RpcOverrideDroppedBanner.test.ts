import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';

let dataSources: { droppedRpcReason: string | null };

async function render(droppedRpcReason: string | null) {
	vi.resetModules();
	dataSources = { droppedRpcReason };
	vi.doMock('#lib/stores/index.js', () => ({ dataSources }));
	const { mount, unmount, flushSync } = await import('svelte');
	const { default: Banner } =
		await import('#lib/components/banners/RpcOverrideDroppedBanner.svelte');
	const target = document.createElement('div');
	const component = mount(Banner, { target });
	flushSync();
	return { target, component, unmount, flushSync };
}

describe('RpcOverrideDroppedBanner', () => {
	beforeEach(() => {
		vi.resetModules();
	});

	afterEach(() => {
		vi.doUnmock('#lib/stores/index.js');
	});

	it('is hidden when the last load removed no RPC', async () => {
		const { target, component, unmount, flushSync } = await render(null);
		expect(target.querySelector('.info-banner')).toBeNull();
		unmount(component);
	});

	it('says why the RPC was removed and that the app’s own is back', async () => {
		const { target, component, unmount, flushSync } = await render(
			'It serves chain 11155111, not chain 1.'
		);
		const text = target.querySelector('.info-banner')?.textContent?.replace(/\s+/g, ' ');
		expect(text).toContain('Your own RPC was removed: It serves chain 11155111, not chain 1.');
		expect(text).toContain("The app's RPC is in use again.");
		unmount(component);
	});

	it('closes when dismissed', async () => {
		const { target, component, unmount, flushSync } = await render(
			'Its latest block is 180 minutes old.'
		);
		target.querySelector<HTMLButtonElement>('button.dismiss')?.click();
		flushSync();
		expect(target.querySelector('.info-banner')).toBeNull();
		unmount(component);
	});
});

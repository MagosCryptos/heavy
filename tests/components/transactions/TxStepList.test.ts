import { describe, it, expect, vi, afterEach } from 'vitest';
import { mount, unmount } from 'svelte';
import type { TxStep } from '#lib/internals/flows/types.js';

/**
 * A sent step links to its transaction on the chain's configured explorer.
 * The link used to be hardcoded to etherscan.io.
 */

vi.mock('#lib/internals/web3/env.js', () => ({
	CHAIN_CONFIG: { blockExplorer: { name: 'Test', url: 'https://explorer.test/' } }
}));

const { default: TxStepList } = await import('#lib/components/transactions/TxStepList.svelte');

const HASH = `0x${'ab'.repeat(32)}` as const;

let component: ReturnType<typeof mount> | null = null;

afterEach(() => {
	if (component) unmount(component);
	component = null;
	document.body.innerHTML = '';
});

describe('TxStepList', () => {
	it("links a sent step to the configured explorer's transaction page", () => {
		const target = document.createElement('div');
		document.body.appendChild(target);
		const steps: TxStep[] = [
			{ id: 'approve', label: 'Approve BOLD', status: 'success', txHash: HASH }
		];
		component = mount(TxStepList, { target, props: { steps, currentIndex: 0 } });

		const link = target.querySelector<HTMLAnchorElement>('.step-tx-link')!;
		expect(link.href).toBe(`https://explorer.test/tx/${HASH}`);
		expect(link.target).toBe('_blank');
	});
});

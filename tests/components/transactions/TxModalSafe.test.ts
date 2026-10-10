import { describe, it, expect, afterEach, vi } from 'vitest';
import { mount, unmount, flushSync } from 'svelte';
import type { TxRequest } from '#lib/transactions/types.js';

const SAFE_TX_HASH = ('0x' + 'a'.repeat(64)) as `0x${string}`;

// A connected Safe whose proposal never executes
const mocks = vi.hoisted(() => ({
	waitForSafe: vi.fn((_hash: string, _signal?: AbortSignal) => new Promise<never>(() => {}))
}));

vi.mock('@wagmi/core', () => ({
	waitForTransactionReceipt: vi.fn(),
	getTransactionReceipt: vi.fn()
}));
vi.mock('#lib/web3/index.js', () => ({
	wagmiConfig: {},
	waitForSafeTransaction: mocks.waitForSafe,
	CHAIN_CONFIG: { id: 1, name: 'Ethereum' }
}));
vi.mock('#lib/stores/index.js', () => ({
	wallet: {
		isSafe: true,
		address: '0x1234',
		chainId: 1,
		onContextChange: () => () => {},
		fetchEthBalance: vi.fn()
	}
}));

const { default: TxModal } = await import('#lib/components/transactions/TxModal.svelte');
const { txContext } = await import('#lib/transactions/context.svelte.js');

const request = { flowId: 'closeTrove', account: '0x1234' } as unknown as TxRequest;

let component: ReturnType<typeof mount> | null = null;

function button(target: HTMLElement, label: string) {
	return [...target.querySelectorAll('button')].find((el) => el.textContent?.trim() === label) as
		HTMLButtonElement | undefined;
}

describe('TxModal with a queued Safe proposal', () => {
	afterEach(() => {
		txContext.dismiss();
		if (component) unmount(component);
		component = null;
	});

	// Cancel stayed disabled while the flow was pending, so a Safe user
	// waiting days for co-signers could only leave by reloading the page
	it('can be closed, which stops the poll', async () => {
		const target = document.createElement('div');
		component = mount(TxModal, { target });

		void txContext.startFlow(request, {
			title: 'Close Loan',
			getSteps: async () => [{ id: 's1', label: 'Close', execute: async () => SAFE_TX_HASH }],
			getSuccessMessage: () => 'done'
		});
		await vi.waitFor(() => expect(mocks.waitForSafe).toHaveBeenCalled());
		flushSync();

		expect(target.textContent).toContain('Queued in your Safe');
		const close = button(target, 'Close');
		expect(close?.disabled).toBe(false);

		close?.click();
		flushSync();

		expect(mocks.waitForSafe.mock.calls[0][1]?.aborted).toBe(true);
		expect(txContext.isOpen).toBe(false);
		expect(target.querySelector('[role="dialog"]')).toBeNull();
	});
});

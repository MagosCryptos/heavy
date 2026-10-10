import { describe, it, expect, afterEach, vi } from 'vitest';
import { mount, unmount, flushSync } from 'svelte';
import type { TxRequest } from '#lib/transactions/types.js';

const TX_HASH = ('0x' + '1'.repeat(64)) as `0x${string}`;
const SAFE_TX_HASH = ('0x' + 'a'.repeat(64)) as `0x${string}`;

// A connected wallet whose transactions never mine, and whose Safe proposals
// never execute
const mocks = vi.hoisted(() => ({
	wallet: {
		isSafe: false,
		address: '0x1234',
		chainId: 1,
		onContextChange: () => () => {},
		fetchEthBalance: () => Promise.resolve()
	},
	waitForReceipt: () => new Promise<never>(() => {}),
	waitForSafe: (_hash: string, _signal?: AbortSignal) => new Promise<never>(() => {})
}));
const waitForSafe = vi.fn(mocks.waitForSafe);

vi.mock('@wagmi/core', () => ({
	waitForTransactionReceipt: mocks.waitForReceipt,
	getTransactionReceipt: vi.fn()
}));
vi.mock('#lib/web3/index.js', () => ({
	wagmiConfig: {},
	waitForSafeTransaction: (...args: Parameters<typeof mocks.waitForSafe>) => waitForSafe(...args),
	CHAIN_CONFIG: { id: 1, name: 'Ethereum' }
}));
vi.mock('#lib/stores/index.js', () => ({ wallet: mocks.wallet }));

const { default: TxModal } = await import('#lib/components/transactions/TxModal.svelte');
const { txContext } = await import('#lib/transactions/context.svelte.js');

const request = { flowId: 'closeTrove', account: '0x1234' } as unknown as TxRequest;

let component: ReturnType<typeof mount> | null = null;

function button(target: HTMLElement, label: string) {
	return [...target.querySelectorAll('button')].find((el) => el.textContent?.trim() === label) as
		HTMLButtonElement | undefined;
}

function statusText(target: HTMLElement) {
	return target.querySelector('.status-message')?.textContent?.trim();
}

function start(execute: () => Promise<`0x${string}`>) {
	void txContext.startFlow(request, {
		title: 'Close Loan',
		getSteps: async () => [{ id: 's1', label: 'Close', execute }],
		getSuccessMessage: () => 'done'
	});
}

describe('TxModal while a flow is running', () => {
	afterEach(() => {
		txContext.dismiss();
		if (component) unmount(component);
		component = null;
		mocks.wallet.isSafe = false;
		waitForSafe.mockClear();
	});

	// The modal asked the user to confirm in their wallet for the whole
	// flow, including while the signed transaction was being mined
	it('asks for the wallet until the transaction is sent, then waits for it to be mined', async () => {
		const target = document.createElement('div');
		component = mount(TxModal, { target });

		let sign!: (hash: `0x${string}`) => void;
		const execute = vi.fn(() => new Promise<`0x${string}`>((resolve) => (sign = resolve)));
		start(execute);
		await vi.waitFor(() => expect(execute).toHaveBeenCalled());
		flushSync();

		expect(statusText(target)).toBe('Confirm in your wallet');

		sign(TX_HASH);
		await vi.waitFor(() => expect(txContext.isMining).toBe(true));
		flushSync();

		expect(statusText(target)).toBe('Waiting for confirmation…');
	});

	// Cancel stayed disabled while the flow was pending, so a Safe user
	// waiting days for co-signers could only leave by reloading the page
	it('can be closed while a Safe proposal is queued, which stops the poll', async () => {
		mocks.wallet.isSafe = true;
		const target = document.createElement('div');
		component = mount(TxModal, { target });

		start(async () => SAFE_TX_HASH);
		await vi.waitFor(() => expect(waitForSafe).toHaveBeenCalled());
		flushSync();

		expect(statusText(target)).toContain('Queued in your Safe');
		const close = button(target, 'Close');
		expect(close?.disabled).toBe(false);

		close?.click();
		flushSync();

		expect(waitForSafe.mock.calls[0][1]?.aborted).toBe(true);
		expect(txContext.isOpen).toBe(false);
		expect(target.querySelector('[role="dialog"]')).toBeNull();
	});
});

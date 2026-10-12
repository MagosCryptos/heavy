import { describe, it, expect, afterEach, vi } from 'vitest';
import { mount, unmount, flushSync } from 'svelte';
import type { TxRequest } from '#lib/transactions/types.js';

const TX_HASH = ('0x' + '1'.repeat(64)) as `0x${string}`;
const SAFE_TX_HASH = ('0x' + 'a'.repeat(64)) as `0x${string}`;

// A connected wallet whose transactions never mine, and whose Safe proposals
// never execute
const mocks = vi.hoisted(() => ({
	wallet: {
		address: '0x1234',
		chainId: 1,
		onContextChange: () => () => {},
		fetchEthBalance: () => Promise.resolve()
	},
	safe: false,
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
	isSafeAccount: async () => mocks.safe,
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

function start(
	execute: () => Promise<`0x${string}`>,
	options: Parameters<typeof txContext.startFlow>[2] = {}
) {
	void txContext.startFlow(
		request,
		{
			title: 'Close Loan',
			getSteps: async () => [{ id: 's1', label: 'Close', execute }],
			getSuccessMessage: () => 'done'
		},
		options
	);
}

describe('TxModal while a flow is running', () => {
	afterEach(() => {
		txContext.dismiss();
		if (component) unmount(component);
		component = null;
		mocks.safe = false;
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

	// The status changed silently for a screen reader: there was no live region
	it('announces each status change from one live region', async () => {
		const target = document.createElement('div');
		component = mount(TxModal, { target });

		let sign!: (hash: `0x${string}`) => void;
		const execute = vi.fn(() => new Promise<`0x${string}`>((resolve) => (sign = resolve)));
		start(execute);
		await vi.waitFor(() => expect(execute).toHaveBeenCalled());
		flushSync();

		const region = target.querySelector('[role="status"][aria-live="polite"]');
		expect(region?.textContent?.trim()).toBe('Confirm in your wallet');

		sign(TX_HASH);
		await vi.waitFor(() => expect(txContext.isMining).toBe(true));
		flushSync();

		// The same node, so the change is announced rather than a new region appearing
		expect(target.querySelector('[role="status"][aria-live="polite"]')).toBe(region);
		expect(region?.textContent?.trim()).toBe('Waiting for confirmation…');
	});

	// Multiply and leverage signed a DEX-quoted debt nobody was shown again
	it('shows the review first, and starts the steps on Confirm', async () => {
		const target = document.createElement('div');
		component = mount(TxModal, { target });

		const execute = vi.fn(() => new Promise<`0x${string}`>(() => {}));
		start(execute, {
			review: [
				{ label: 'Debt', value: '32,288.00 BOLD' },
				{ label: 'Price impact', value: '0.40%' }
			]
		});
		await vi.waitFor(() => expect(txContext.isReview).toBe(true));
		flushSync();

		const rows = [...target.querySelectorAll('.review-row')].map((row) =>
			[...row.children].map((cell) => cell.textContent?.trim())
		);
		expect(rows).toEqual([
			['Debt', '32,288.00 BOLD'],
			['Price impact', '0.40%']
		]);
		expect(button(target, 'Cancel')?.disabled).toBe(false);
		expect(execute).not.toHaveBeenCalled();

		button(target, 'Confirm')?.click();
		await vi.waitFor(() => expect(execute).toHaveBeenCalled());
		flushSync();

		expect(target.querySelector('.review')).toBeNull();
		expect(statusText(target)).toBe('Confirm in your wallet');
	});

	// Cancel stayed disabled while the flow was pending, so a Safe user
	// waiting days for co-signers could only leave by reloading the page
	it('can be closed while a Safe proposal is queued, which stops the poll', async () => {
		mocks.safe = true;
		const target = document.createElement('div');
		component = mount(TxModal, { target });

		start(async () => SAFE_TX_HASH);
		await vi.waitFor(() => expect(waitForSafe).toHaveBeenCalled());
		flushSync();

		expect(statusText(target)).toContain('Queued in your Safe');
		// Upstream links the proposal in the Safe app, with Sepolia's prefix
		// hardcoded; on mainnet it's eth:
		const link = target.querySelector<HTMLAnchorElement>('.status-message a')!;
		expect([link.textContent?.trim(), link.href, link.target, link.rel]).toEqual([
			'Open it in the Safe app ↗',
			`https://app.safe.global/transactions/tx?id=multisig_0x1234_${SAFE_TX_HASH}&safe=eth:0x1234`,
			'_blank',
			'noopener noreferrer'
		]);
		const close = button(target, 'Close');
		expect(close?.disabled).toBe(false);

		close?.click();
		flushSync();

		expect(waitForSafe.mock.calls[0][1]?.aborted).toBe(true);
		expect(txContext.isOpen).toBe(false);
		expect(target.querySelector('[role="dialog"]')).toBeNull();
	});
});

import { describe, it, expect, afterEach, vi } from 'vitest';
import { makeFlowContext } from '../../mocks/flowContext.js';
import FlowContextHost from '../../mocks/FlowContextHost.svelte';
import { mount, unmount, flushSync } from 'svelte';
import type { TxRequest } from '#lib/internals/recipes/types.js';

/**
 * /transactions shows the flow the modal shows. A flow whose terms are spent
 * offered Retry here, which does nothing for one, and the held message said
 * "a transaction" however many were waiting.
 */

const mocks = vi.hoisted(() => ({
	waiting: 0,
	back: () => {}
}));

vi.mock('viem/actions', async (importOriginal) => ({
	...(await importOriginal<typeof import('viem/actions')>()),
	waitForTransactionReceipt: () => new Promise<never>(() => {})
}));
vi.mock('@wagmi/core', () => ({
	getTransactionReceipt: vi.fn(),
	getBlockNumber: vi.fn().mockResolvedValue(0n)
}));
vi.mock('#lib/internals/web3/index.js', () => ({
	wagmiConfig: { getClient: () => ({}) },
	waitForSafeTransaction: vi.fn(),
	isSafeAccount: async () => false,
	readSentTransaction: async () => null,
	readWaitingTransactionCount: async () => mocks.waiting,
	noteMinedTransaction: vi.fn()
}));
vi.mock('#lib/state/index.js', () => ({
	wallet: {
		address: '0x1234',
		chainId: 1,
		onContextChange: () => () => {}
	},
	waitingTransactions: { refresh: () => {} }
}));

const { default: Page } = await import('../../../src/routes/transactions/+page.svelte');
// The real flow context, which the host sets for what is mounted
const flowContext = await makeFlowContext();
const { Web3TermsMovedError } = await import('#lib/web3state/index.js');

const request = { recipeId: 'closeTrove', account: '0x1234' } as unknown as TxRequest;

let component: ReturnType<typeof mount> | null = null;

function render() {
	const target = document.createElement('div');
	document.body.appendChild(target);
	component = mount(FlowContextHost, { target, props: { Inner: Page, flowContext } });
	flushSync();
	return target;
}

function buttons(target: HTMLElement) {
	return [...target.querySelectorAll('button')].map((el) => el.textContent?.trim());
}

function start(send: () => Promise<`0x${string}`>) {
	void flowContext.startFlow(request, {
		title: 'Close Loan',
		getSteps: async () => [{ id: 's1', label: 'Close', send }],
		getSuccessMessage: () => 'done'
	});
}

afterEach(() => {
	if (component) unmount(component);
	component = null;
	document.body.innerHTML = '';
	flowContext.dismiss();
	mocks.waiting = 0;
});

describe('/transactions', () => {
	it('offers Retry for a failure the same terms can still get past', async () => {
		start(() => Promise.reject(new Error('User rejected the request.')));
		const target = render();

		await vi.waitFor(() => expect(buttons(target)).toContain('Retry'));
		expect(buttons(target)).not.toContain('Start again');
	});

	it('offers Start again, and no Retry, for a flow whose terms are spent', async () => {
		start(() => Promise.reject(new Web3TermsMovedError('The price moved.')));
		const target = render();

		await vi.waitFor(() => expect(buttons(target)).toContain('Start again'));
		expect(buttons(target)).not.toContain('Retry');
	});

	it('goes back to the form on Start again, the flow dropped', async () => {
		const back = vi.spyOn(window.history, 'back').mockImplementation(() => {});
		start(() => Promise.reject(new Web3TermsMovedError('The price moved.')));
		const target = render();
		await vi.waitFor(() => expect(buttons(target)).toContain('Start again'));

		[...target.querySelectorAll('button')]
			.find((el) => el.textContent?.trim() === 'Start again')!
			.click();
		flushSync();

		expect(flowContext.flow).toBe(null);
		expect(back).toHaveBeenCalledTimes(1);
		back.mockRestore();
	});

	it('says how many transactions a held flow waits behind', async () => {
		mocks.waiting = 3;
		start(() => Promise.resolve(('0x' + '1'.repeat(64)) as `0x${string}`));
		const target = render();

		await vi.waitFor(() => expect(flowContext.flow?.status === 'held').toBe(true));
		flushSync();
		expect(target.textContent).toContain(
			'3 transactions from this account are still waiting to be mined'
		);
	});
});

// The flow context imports the wallet by path: hand
// it the wallet and the banner's count this file's mock of the barrel holds
vi.mock('#lib/state/account/wallet.svelte.js', async () => ({
	wallet: (await import('#lib/state/index.js')).wallet
}));
vi.mock('#lib/state/account/waitingTransactions.svelte.js', async () => {
	const state = (await import('#lib/state/index.js')) as { waitingTransactions?: unknown };
	return {
		waitingTransactions: 'waitingTransactions' in state ? state.waitingTransactions : undefined
	};
});

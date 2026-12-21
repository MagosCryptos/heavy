import { describe, it, expect, afterEach, vi } from 'vitest';
import { makeFlowContext } from '../../mocks/flowContext.js';
import FlowContextHost from '../../mocks/FlowContextHost.svelte';
import { mount, unmount, flushSync } from 'svelte';
import { BaseError, ContractFunctionRevertedError, HttpRequestError } from 'viem';
import type { TxRequest } from '#lib/internals/recipes/types.js';
import { blockAt } from '../../mocks/blocks.js';

const TX_HASH = ('0x' + '1'.repeat(64)) as `0x${string}`;
const SAFE_TX_HASH = ('0x' + 'a'.repeat(64)) as `0x${string}`;

// A connected wallet whose transactions never mine, and whose Safe proposals
// never execute
const mocks = vi.hoisted(() => ({
	wallet: {
		address: '0x1234',
		chainId: 1,
		onContextChange: () => () => {}
	},
	safe: false,
	// The account's transactions still waiting to be mined when a flow starts
	waiting: 0,
	// What a count of them waits for before it answers
	counting: Promise.resolve(),
	waitForReceipt: () => new Promise<never>(() => {}),
	simulate: (..._args: unknown[]) => Promise.resolve(),
	waitForSafe: (_hash: string, _signal?: AbortSignal) => new Promise<never>(() => {})
}));
const waitForSafe = vi.fn(mocks.waitForSafe);

vi.mock('viem/actions', async (importOriginal) => ({
	...(await importOriginal<typeof import('viem/actions')>()),
	waitForTransactionReceipt: () => mocks.waitForReceipt()
}));
vi.mock('@wagmi/core', () => ({
	getClient: () => undefined,
	getBlock: async () => blockAt(1n),
	// What the account has sent, and what of it is mined
	getTransactionCount: async (_config: unknown, { blockTag }: { blockTag: string }) => {
		await mocks.counting;
		return blockTag === 'pending' ? mocks.waiting : 0;
	},
	getTransactionReceipt: vi.fn(),
	simulateContract: (...args: unknown[]) => mocks.simulate(...args),
	writeContract: vi.fn(),
	getBlockNumber: vi.fn().mockResolvedValue(0n)
}));
vi.mock('#lib/internals/web3/index.js', () => ({
	wagmiConfig: { getClient: () => ({}) },
	waitForSafeTransaction: (...args: Parameters<typeof mocks.waitForSafe>) => waitForSafe(...args),
	isSafeAccount: async () => mocks.safe,
	readSentTransaction: async () => null,
	CHAIN_CONFIG: { id: 1, name: 'Ethereum' }
}));
vi.mock('#lib/state/index.js', () => ({
	wallet: mocks.wallet
}));

const { default: TxModal } = await import('#lib/components/transactions/TxModal.svelte');
// The real flow context, which the host sets for what is mounted
const flowContext = await makeFlowContext();

const request = { recipeId: 'closeTrove', account: '0x1234' } as unknown as TxRequest;

let component: ReturnType<typeof mount> | null = null;

function button(target: HTMLElement, label: string) {
	return [...target.querySelectorAll('button')].find((el) => el.textContent?.trim() === label) as
		HTMLButtonElement | undefined;
}

function statusText(target: HTMLElement) {
	return target.querySelector('.status-message')?.textContent?.trim();
}

function start(
	send: () => Promise<`0x${string}`>,
	options: Parameters<typeof flowContext.startFlow>[2] = {}
) {
	void flowContext.startFlow(
		request,
		{
			title: 'Close Loan',
			getSteps: async () => [{ id: 's1', label: 'Close', send }],
			getSuccessMessage: () => 'done'
		},
		options
	);
}

describe('TxModal while a flow is running', () => {
	afterEach(() => {
		flowContext.dismiss();
		if (component) unmount(component);
		component = null;
		mocks.safe = false;
		waitForSafe.mockClear();
	});

	// The modal asked the user to confirm in their wallet for the whole
	// flow, including while the signed transaction was being mined
	it('asks for the wallet until the transaction is sent, then waits for it to be mined', async () => {
		const target = document.createElement('div');
		component = mount(FlowContextHost, { target, props: { Inner: TxModal, flowContext } });

		let sign!: (hash: `0x${string}`) => void;
		const send = vi.fn(() => new Promise<`0x${string}`>((resolve) => (sign = resolve)));
		start(send);
		await vi.waitFor(() => expect(send).toHaveBeenCalled());
		flushSync();

		expect(statusText(target)).toBe('Confirm in your wallet');

		sign(TX_HASH);
		await vi.waitFor(() => expect(flowContext.flow?.isMining === true).toBe(true));
		flushSync();

		expect(statusText(target)).toBe('Waiting for confirmation…');
	});

	// Cancel is disabled while the wallet is asked, and a prompt that never
	// shows left the page inert with no word on how to get out
	it('says how to get out when no wallet prompt appears, until the transaction is sent', async () => {
		const target = document.createElement('div');
		component = mount(FlowContextHost, { target, props: { Inner: TxModal, flowContext } });

		let sign!: (hash: `0x${string}`) => void;
		start(() => new Promise<`0x${string}`>((resolve) => (sign = resolve)));
		await vi.waitFor(() => expect((flowContext.flow?.currentStep ?? null)?.status).toBe('pending'));
		flushSync();

		expect(target.querySelector('.status-hint')?.textContent).toContain(
			'If no prompt appears, reload the page.'
		);

		sign(TX_HASH);
		await vi.waitFor(() => expect(flowContext.flow?.isMining === true).toBe(true));
		flushSync();
		expect(target.querySelector('.status-hint')).toBeNull();
	});

	// The status changed silently for a screen reader: there was no live region
	it('announces each status change from one live region', async () => {
		const target = document.createElement('div');
		component = mount(FlowContextHost, { target, props: { Inner: TxModal, flowContext } });

		let sign!: (hash: `0x${string}`) => void;
		const send = vi.fn(() => new Promise<`0x${string}`>((resolve) => (sign = resolve)));
		start(send);
		await vi.waitFor(() => expect(send).toHaveBeenCalled());
		flushSync();

		const region = target.querySelector('[role="status"][aria-live="polite"]');
		expect(region?.textContent?.trim()).toMatch(/^Confirm in your wallet/);

		sign(TX_HASH);
		await vi.waitFor(() => expect(flowContext.flow?.isMining === true).toBe(true));
		flushSync();

		// The same node, so the change is announced rather than a new region appearing
		expect(target.querySelector('[role="status"][aria-live="polite"]')).toBe(region);
		expect(region?.textContent?.trim()).toBe('Waiting for confirmation…');
	});

	// Multiply and leverage signed a DEX-quoted debt nobody was shown again
	it('shows the review first, and starts the steps on Confirm', async () => {
		const target = document.createElement('div');
		component = mount(FlowContextHost, { target, props: { Inner: TxModal, flowContext } });

		const send = vi.fn(() => new Promise<`0x${string}`>(() => {}));
		start(send, {
			review: [
				{ label: 'Debt', value: '32,288.00 BOLD' },
				{ label: 'Price impact', value: '0.40%' }
			]
		});
		await vi.waitFor(() => expect(flowContext.flow?.status === 'review').toBe(true));
		flushSync();

		const rows = [...target.querySelectorAll('.review-row')].map((row) =>
			[...row.children].map((cell) => cell.textContent?.trim())
		);
		expect(rows).toEqual([
			['Debt', '32,288.00 BOLD'],
			['Price impact', '0.40%']
		]);
		expect(button(target, 'Cancel')?.disabled).toBe(false);
		expect(send).not.toHaveBeenCalled();

		button(target, 'Confirm')?.click();
		await vi.waitFor(() => expect(send).toHaveBeenCalled());
		flushSync();

		expect(target.querySelector('.review')).toBeNull();
		expect(statusText(target)).toBe('Confirm in your wallet');
	});

	// Cancel stayed disabled while the flow was pending, so a Safe user
	// waiting days for co-signers could only leave by reloading the page
	it('can be closed while a Safe proposal is queued, which stops the poll', async () => {
		mocks.safe = true;
		const target = document.createElement('div');
		component = mount(FlowContextHost, { target, props: { Inner: TxModal, flowContext } });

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

		expect(waitForSafe.mock.calls[0]![1]?.aborted).toBe(true);
		expect(flowContext.isOpen).toBe(false);
		expect(target.querySelector('[role="dialog"]')).toBeNull();
	});
});

// A transaction in flight can't be dismissed: the modal would lose its hash
// and the user could submit the same flow again. The guard is
// dismissible={…} on the modal in TxModal.svelte.
describe('TxModal dismissal', () => {
	afterEach(() => {
		flowContext.dismiss();
		if (component) unmount(component);
		component = null;
	});

	function pressEscape() {
		window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
	}

	function expectStillOpen(target: HTMLElement) {
		pressEscape();
		target.querySelector<HTMLElement>('.modal-backdrop')?.click();
		flushSync();

		expect(flowContext.isOpen).toBe(true);
		expect(flowContext.flow).not.toBeNull();
		expect(target.querySelector('.modal-backdrop')).toBeTruthy();
		expect(target.querySelector('.close-button')).toBeNull();
		expect(button(target, 'Cancel')?.disabled).toBe(true);
	}

	it('stays open on Escape and a backdrop click while the wallet is asked, and once the transaction is sent', async () => {
		const target = document.createElement('div');
		component = mount(FlowContextHost, { target, props: { Inner: TxModal, flowContext } });

		let sign!: (hash: `0x${string}`) => void;
		const send = vi.fn(() => new Promise<`0x${string}`>((resolve) => (sign = resolve)));
		start(send);
		await vi.waitFor(() => expect(send).toHaveBeenCalled());
		flushSync();
		expect(statusText(target)).toBe('Confirm in your wallet');
		expectStillOpen(target);

		sign(TX_HASH);
		await vi.waitFor(() => expect(flowContext.flow?.isMining === true).toBe(true));
		flushSync();
		expect(statusText(target)).toBe('Waiting for confirmation…');
		expectStillOpen(target);
	});

	it('closes on Escape after a failure', async () => {
		const target = document.createElement('div');
		component = mount(FlowContextHost, { target, props: { Inner: TxModal, flowContext } });

		start(async () => {
			throw new Error('rejected');
		});
		await vi.waitFor(() => expect(flowContext.flow?.status === 'error').toBe(true));
		flushSync();
		expect(target.querySelector('.close-button')).toBeTruthy();

		pressEscape();
		flushSync();

		expect(flowContext.isOpen).toBe(false);
		expect(flowContext.flow).toBeNull();
	});

	it('closes on Escape from the review, without sending anything', async () => {
		const target = document.createElement('div');
		component = mount(FlowContextHost, { target, props: { Inner: TxModal, flowContext } });

		const send = vi.fn(() => new Promise<`0x${string}`>(() => {}));
		start(send, { review: [{ label: 'Debt', value: '1.00 BOLD' }] });
		await vi.waitFor(() => expect(flowContext.flow?.status === 'review').toBe(true));
		flushSync();

		pressEscape();
		flushSync();

		expect(flowContext.isOpen).toBe(false);
		expect(send).not.toHaveBeenCalled();
	});
});

// The request for the receipt failed (a network switched, a tab put to sleep):
// the modal said "HTTP request failed." over a step that had "Failed", with no
// link, and Escape let go of a transaction that was on its way
describe('TxModal once it has lost sight of a transaction it sent', () => {
	const neverMined = mocks.waitForReceipt;

	afterEach(() => {
		flowContext.dismiss();
		if (component) unmount(component);
		component = null;
		mocks.waitForReceipt = neverMined;
	});

	async function lostSight() {
		const target = document.createElement('div');
		component = mount(FlowContextHost, { target, props: { Inner: TxModal, flowContext } });
		mocks.waitForReceipt = () =>
			Promise.reject(new HttpRequestError({ url: 'https://rpc.example', status: 429 }));
		const send = vi.fn(async () => TX_HASH);
		start(send);
		await vi.waitFor(() => expect(flowContext.flow?.status).toBe('error'));
		flushSync();
		mocks.waitForReceipt = neverMined;
		return { target, send };
	}

	it('says it was sent, and links to it', async () => {
		const { target } = await lostSight();

		expect(statusText(target)).toContain('Your transaction was sent');
		expect(target.textContent).not.toContain('HTTP request failed');
		expect(target.textContent).not.toContain('Failed');
		expect(target.querySelector<HTMLAnchorElement>('.step-tx-link')?.href).toContain(TX_HASH);
	});

	it('is closed by its button alone, which says what that means', async () => {
		const { target } = await lostSight();

		window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
		target.querySelector<HTMLElement>('.modal-backdrop')?.click();
		flushSync();
		expect(flowContext.flow).not.toBeNull();
		expect(target.querySelector('.close-button')).toBeNull();
		expect(target.querySelector('.status-hint')?.textContent).toContain('keeps no record of it');

		button(target, 'Close')!.click();
		flushSync();
		expect(flowContext.flow).toBeNull();
	});

	it('waits for it again on Retry, and asks the wallet nothing', async () => {
		const { target, send } = await lostSight();

		button(target, 'Retry')!.click();
		await vi.waitFor(() => expect(flowContext.flow?.isMining).toBe(true));
		flushSync();

		expect(statusText(target)).toBe('Waiting for confirmation…');
		expect(target.querySelector('.status-hint')).toBeNull();
		expect(send).toHaveBeenCalledTimes(1);
	});
});

describe('TxModal after a step built from a quote reverts', () => {
	afterEach(() => {
		flowContext.dismiss();
		if (component) unmount(component);
		component = null;
		mocks.simulate = () => Promise.resolve();
	});

	// The same terms would revert again, so the modal offered a Retry that
	// could only fail. Through the layer's real writeContract, whose simulation reverts.
	async function failQuotedStep(simulationError: Error) {
		mocks.simulate = () => Promise.reject(simulationError);
		const { writeContract } = await import('#lib/web3state/index.js');
		void flowContext.startFlow(request, {
			title: 'Increase Leverage',
			getSteps: async () => [
				{
					id: 's1',
					label: 'Increase Leverage',
					drops: ['quotes'],
					send: () =>
						writeContract({
							address: '0x0000000000000000000000000000000000000001',
							abi: [],
							chainId: 1,
							account: '0x1234',
							functionName: 'leverUpTrove',
							args: []
						} as never)
				}
			],
			getSuccessMessage: () => 'done',
			getBackLink: () => ({ path: 'loan/leverage/', label: 'Back to Position' })
		});
		await vi.waitFor(() => expect(flowContext.flow?.status === 'error').toBe(true));
		flushSync();
	}

	it('offers Start again in place of Retry, and closing the modal keeps the page', async () => {
		const target = document.createElement('div');
		component = mount(FlowContextHost, { target, props: { Inner: TxModal, flowContext } });

		await failQuotedStep(
			new BaseError('The contract function reverted', {
				cause: new ContractFunctionRevertedError({
					abi: [],
					functionName: 'leverUpTrove',
					message: 'Too little received'
				})
			})
		);

		expect(statusText(target)).toContain('Start again for fresh ones.');
		expect(button(target, 'Retry')).toBeUndefined();
		expect(button(target, 'Back to Position')).toBeTruthy();

		button(target, 'Start again')!.click();
		flushSync();

		expect(flowContext.isOpen).toBe(false);
		expect(flowContext.flow).toBeNull();
	});

	it('still offers Retry when the simulation could not run', async () => {
		const target = document.createElement('div');
		component = mount(FlowContextHost, { target, props: { Inner: TxModal, flowContext } });

		await failQuotedStep(new BaseError('HTTP request failed'));

		expect(button(target, 'Retry')).toBeTruthy();
		expect(button(target, 'Start again')).toBeUndefined();
	});
});

describe('TxModal while the account has transactions waiting to be mined', () => {
	afterEach(() => {
		flowContext.dismiss();
		if (component) unmount(component);
		component = null;
		mocks.waiting = 0;
	});

	async function startHeld(waiting: number) {
		mocks.waiting = waiting;
		const target = document.createElement('div');
		component = mount(FlowContextHost, { target, props: { Inner: TxModal, flowContext } });
		const send = vi.fn(() => new Promise<`0x${string}`>(() => {}));
		start(send);
		await vi.waitFor(() => expect(flowContext.flow?.status === 'held').toBe(true));
		flushSync();
		return { target, send };
	}

	it('says one is waiting, and sends this one only on Send anyway', async () => {
		const { target, send } = await startHeld(1);

		expect(statusText(target)).toContain(
			'A transaction from this account is still waiting to be mined. This one would queue behind it'
		);
		expect(send).not.toHaveBeenCalled();

		button(target, 'Send anyway')!.click();
		await vi.waitFor(() => expect(send).toHaveBeenCalledTimes(1));
		flushSync();
		expect(statusText(target)).toBe('Confirm in your wallet');
	});

	it('says how many are waiting', async () => {
		const { target } = await startHeld(2);

		expect(statusText(target)).toContain(
			'2 transactions from this account are still waiting to be mined. This one would queue behind them'
		);
	});

	it('sends nothing on Cancel, or on Escape', async () => {
		const first = await startHeld(1);
		button(first.target, 'Cancel')!.click();
		flushSync();
		expect(flowContext.flow).toBeNull();
		expect(first.send).not.toHaveBeenCalled();
		unmount(component!);

		const second = await startHeld(1);
		window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
		flushSync();
		expect(flowContext.isOpen).toBe(false);
		expect(second.send).not.toHaveBeenCalled();
	});
});

// A Retry for a step the wallet gave no answer for counts the account's
// transactions before it asks again: the modal said "Confirm in your wallet"
// meanwhile, with no prompt on its way yet
describe('TxModal while a Retry counts the account’s transactions', () => {
	afterEach(() => {
		flowContext.dismiss();
		if (component) unmount(component);
		component = null;
		mocks.counting = Promise.resolve();
	});

	/** A flow whose wallet gave no answer, retried, with the count still on its way */
	async function retried() {
		const target = document.createElement('div');
		component = mount(FlowContextHost, { target, props: { Inner: TxModal, flowContext } });
		const send = vi.fn(() => Promise.reject<`0x${string}`>(new Error('Request expired')));
		start(send);
		await vi.waitFor(() => expect(flowContext.flow?.status).toBe('error'));
		flushSync();
		let counted!: () => void;
		mocks.counting = new Promise((resolve) => (counted = resolve));
		button(target, 'Retry')!.click();
		flushSync();
		const lands = async () => {
			counted();
			await mocks.counting;
			await new Promise((resolve) => setTimeout(resolve, 0));
			flushSync();
		};
		return { target, send, lands };
	}

	it('says so, and asks the wallet nothing on Cancel, or on Escape', async () => {
		const first = await retried();
		expect(statusText(first.target)).toBe(
			"Checking this account's transactions before your wallet is asked again…"
		);
		button(first.target, 'Cancel')!.click();
		await first.lands();
		expect(flowContext.flow).toBeNull();
		expect(first.send).toHaveBeenCalledTimes(1);
		unmount(component!);

		const second = await retried();
		window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
		await second.lands();
		expect(flowContext.isOpen).toBe(false);
		expect(second.send).toHaveBeenCalledTimes(1);
	});
});

describe('Leaving the page while a transaction is in flight', () => {
	afterEach(() => {
		flowContext.dismiss();
		if (component) unmount(component);
		component = null;
		mocks.safe = false;
	});

	/** Whether leaving the page now would ask first */
	function leavingAsks() {
		const event = new Event('beforeunload', { cancelable: true });
		window.dispatchEvent(event);
		return event.defaultPrevented;
	}

	// The app keeps no record of what it sent: a reload loses track of it
	it('asks while the wallet is asked and until the transaction is mined, and not otherwise', async () => {
		const target = document.createElement('div');
		component = mount(FlowContextHost, { target, props: { Inner: TxModal, flowContext } });
		expect(leavingAsks()).toBe(false);

		let sign!: (hash: `0x${string}`) => void;
		start(() => new Promise<`0x${string}`>((resolve) => (sign = resolve)));
		await vi.waitFor(() => expect((flowContext.flow?.currentStep ?? null)?.status).toBe('pending'));
		expect(leavingAsks()).toBe(true);

		sign(TX_HASH);
		await vi.waitFor(() => expect(flowContext.flow?.isMining === true).toBe(true));
		expect(leavingAsks()).toBe(true);

		flowContext.dismiss();
		expect(leavingAsks()).toBe(false);
	});

	it("doesn't ask from a review, before anything is sent", async () => {
		const target = document.createElement('div');
		component = mount(FlowContextHost, { target, props: { Inner: TxModal, flowContext } });

		start(() => new Promise<`0x${string}`>(() => {}), {
			review: [{ label: 'Debt', value: '1.00 BOLD' }]
		});
		await vi.waitFor(() => expect(flowContext.flow?.status === 'review').toBe(true));

		expect(leavingAsks()).toBe(false);
	});

	// The Safe keeps a proposal waiting for its co-signers
	it("doesn't ask while a Safe proposal is queued", async () => {
		mocks.safe = true;
		const target = document.createElement('div');
		component = mount(FlowContextHost, { target, props: { Inner: TxModal, flowContext } });

		start(async () => SAFE_TX_HASH);
		await vi.waitFor(() => expect(flowContext.flow?.isQueued === true).toBe(true));

		expect(leavingAsks()).toBe(false);
	});
});

// The flow settings import the wallet by path: hand them the one this file's
// mock of the barrel holds
vi.mock('#lib/state/account/wallet.svelte.js', async () => ({
	wallet: (await import('#lib/state/index.js')).wallet
}));

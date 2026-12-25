import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { mount, unmount, flushSync } from 'svelte';
import { goto } from '$app/navigation';
import TxModal from '#lib/components/transactions/TxModal.svelte';
import { closeTroveRecipe } from '#lib/internals/recipes/closeTrove.js';
import type { CloseTroveRequest } from '#lib/internals/recipes/types.js';
import { makeFlowContext } from '../../mocks/flowContext.js';
import FlowContextHost from '../../mocks/FlowContextHost.svelte';
import { blockAt } from 'web3state-svelte/testing/stand-ins';

// The real flow context, which the host sets for what is mounted
const flowContext = await makeFlowContext();

// What startFlow asks the chain before a flow's first step
vi.mock('#lib/internals/web3/index.js', async (importOriginal) => ({
	...(await importOriginal<typeof import('#lib/internals/web3/index.js')>()),
	isSafeAccount: async () => false,
	readSentTransaction: async () => null
}));

// None of the account's transactions waits to be mined
vi.mock('@wagmi/core', async (importOriginal) => ({
	...(await importOriginal<typeof import('@wagmi/core')>())
}));
vi.mock('viem/actions', async (importOriginal) => ({
	...(await importOriginal<typeof import('viem/actions')>()),
	getBlock: async () => blockAt(1n),
	getTransactionCount: async () => 0
}));

const request: CloseTroveRequest = {
	recipeId: 'closeTrove',
	account: '0x1111111111111111111111111111111111111111',
	branchId: 1,
	troveId: '456'
};

let component: ReturnType<typeof mount> | null = null;

function button(target: HTMLElement, label: string) {
	return [...target.querySelectorAll('button')].find(
		(el) => el.textContent?.trim() === label
	) as HTMLButtonElement;
}

describe('TxModal links', () => {
	beforeEach(() => {
		vi.mocked(goto).mockClear();
	});

	afterEach(() => {
		flowContext.dismiss();
		if (component) unmount(component);
		component = null;
	});

	// The modal outlives the page: a flow started on a loan shown as a
	// Multiply position stays green when the user goes back to the dashboard
	it('wears the theme of the page the flow was started on, wherever the user goes', async () => {
		const target = document.createElement('div');
		component = mount(FlowContextHost, { target, props: { Inner: TxModal, flowContext } });
		document.documentElement.dataset.theme = 'multiply';

		const definition = {
			...closeTroveRecipe,
			getSteps: async () => [{ id: 's1', label: 'Close', send: async () => '0x' as const }]
		};
		await flowContext.startFlow(request, definition);
		flushSync();
		const dialog = target.querySelector<HTMLElement>('[role="dialog"]')!;
		expect(dialog.dataset.theme).toBe('multiply');

		// The next page names its own theme; the flow keeps its own
		document.documentElement.dataset.theme = 'main';
		flushSync();
		expect(dialog.dataset.theme).toBe('multiply');

		delete document.documentElement.dataset.theme;
	});

	// The back link was a bare 'loan/', and /loan without params showed the
	// account's first-listed loan: another one, or a closed one
	it('takes the user back to the same loan', async () => {
		const target = document.createElement('div');
		component = mount(FlowContextHost, { target, props: { Inner: TxModal, flowContext } });

		// The real definition's labels and links, with steps that fail at once
		// (no wallet is connected), so the modal offers the back link
		const definition = {
			...closeTroveRecipe,
			getSteps: async () => [{ id: 's1', label: 'Close', send: async () => '0x' as const }]
		};
		await flowContext.startFlow(request, definition);
		flushSync();

		button(target, 'Back to Loan').click();

		expect(goto).toHaveBeenCalledWith('/loan/close/?coll=1&trove=456');
	});
});

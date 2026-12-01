import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { mount, unmount, flushSync } from 'svelte';
import { goto } from '$app/navigation';
import TxModal from '#lib/components/transactions/TxModal.svelte';
import { closeTroveRecipe } from '#lib/internals/recipes/closeTrove.js';
import type { CloseTroveRequest } from '#lib/internals/recipes/types.js';
import type { makeFlowContext } from '../../mocks/flowContext.js';

const flowContext = (
	await import('#lib/state/transactions/flowContext.svelte.js')
).getFlowContext() as Awaited<ReturnType<typeof makeFlowContext>>;

// What startFlow asks the chain before a flow's first step
vi.mock('#lib/internals/web3/index.js', async (importOriginal) => ({
	...(await importOriginal<typeof import('#lib/internals/web3/index.js')>()),
	isSafeAccount: async () => false,
	readWaitingTransactionCount: async () => 0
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

	// The back link was a bare 'loan/', and /loan without params showed the
	// account's first-listed loan: another one, or a closed one
	it('takes the user back to the same loan', async () => {
		const target = document.createElement('div');
		component = mount(TxModal, { target });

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

// One flow context: what the components take is what the test drives
vi.mock('#lib/state/transactions/flowContext.svelte.js', async (importOriginal) =>
	(await import('../../mocks/flowContext.js')).sharedFlowContext(importOriginal)
);

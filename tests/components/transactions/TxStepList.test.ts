import { describe, it, expect, vi, afterEach } from 'vitest';
import { mount, unmount } from 'svelte';
import type { Web3FlowStep } from '#lib/web3state/index.js';

/**
 * What the list says of a step, and where it links to: the transaction, on
 * the chain's configured explorer (hardcoded to etherscan.io once), whenever
 * one was sent. A step whose transaction was on its way read "Failed", with
 * no link, once the wait for it had failed or the wallet had changed.
 */

vi.mock('#lib/internals/web3/env.js', () => ({
	CHAIN_CONFIG: { blockExplorer: { name: 'Test', url: 'https://explorer.test/' } }
}));

const { default: TxStepList } = await import('#lib/components/transactions/TxStepList.svelte');

const HASH = `0x${'ab'.repeat(32)}` as const;
const REQUEST = `0x${'cd'.repeat(32)}` as const;
type Step = Pick<Web3FlowStep, 'id' | 'label' | 'status' | 'hash' | 'requestId' | 'unmined'>;

let component: ReturnType<typeof mount> | null = null;

afterEach(() => {
	if (component) unmount(component);
	component = null;
	document.body.innerHTML = '';
});

/** The list with one step, as it stands */
function listOf(standing: Partial<Step>) {
	const target = document.createElement('div');
	document.body.appendChild(target);
	const step: Step = {
		id: 'borrow',
		label: 'Borrow 5,000 BOLD',
		status: 'idle',
		hash: undefined,
		requestId: undefined,
		unmined: false,
		...standing
	};
	component = mount(TxStepList, { target, props: { steps: [step], currentIndex: 0 } });
	const link = target.querySelector<HTMLAnchorElement>('a');
	link?.remove();
	const icon = target.querySelector('.step-indicator')!;
	icon.remove();
	return {
		says: target.textContent.replace('Borrow 5,000 BOLD', '').trim(),
		icon: icon.textContent.trim(),
		link
	};
}

describe('TxStepList', () => {
	it("links to the configured explorer's transaction page", () => {
		const { link } = listOf({ status: 'success', hash: HASH });

		expect(link?.href).toBe(`https://explorer.test/tx/${HASH}`);
		expect(link?.target).toBe('_blank');
	});

	it.each<[string, Partial<Step>, { says: string; icon?: string; links: boolean }]>([
		['done', { status: 'success', hash: HASH }, { says: '', icon: '✓', links: true }],
		[
			'on its way',
			{ status: 'confirming', hash: HASH },
			{ says: 'Waiting for confirmation…', links: true }
		],
		[
			'sent and lost sight of',
			{ status: 'error', hash: HASH, unmined: true },
			{ says: 'Sent, not confirmed yet', icon: '…', links: true }
		],
		[
			'mined and reverted',
			{ status: 'error', hash: HASH },
			{ says: 'Failed', icon: '✕', links: true }
		],
		['never sent', { status: 'error' }, { says: 'Failed', icon: '✕', links: false }],
		// The Safe holds it still: only what follows it stopped
		[
			'a proposal no longer followed',
			{ status: 'error', requestId: REQUEST },
			{ says: 'Proposed in your Safe', icon: '…', links: false }
		]
	])('says what is so of a step that is %s', (_standing, step, expected) => {
		const { says, icon, link } = listOf(step);

		expect(says).toBe(expected.says);
		if (expected.icon) expect(icon).toBe(expected.icon);
		expect(link !== null).toBe(expected.links);
	});
});

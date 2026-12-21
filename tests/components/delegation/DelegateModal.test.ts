import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest';
import { flushSync, mount, unmount } from 'svelte';
import { getAddress } from 'viem';
import { invalidate } from '#lib/web3state/invalidation.js';
import type { Address, Delegate } from '#lib/types/index.js';
import type { StateMock } from '../../mocks/stateMock.js';

/**
 * The delegate picker: what it says of an address pasted into it, and what it
 * shows while it reads a delegate again.
 */

const KNOWN = '0x1111111111111111111111111111111111111111' as const;
const PASTED = '0x5aaeb6053f3e94c9b9a09f33669435e7ef1beaed' as const;

const delegateAt = (address: Address): Delegate => ({
	address,
	name: address === KNOWN ? 'Steady' : 'Pasted',
	interestRate: 50_000000000000000n,
	fee: 0.01,
	boldAmount: 0n,
	constraints: {
		minInterestRate: 10_000000000000000n,
		maxInterestRate: 100_000000000000000n,
		minInterestRateChangePeriod: 3600n
	}
});

/** What the chain says of the pasted address: a delegate, or that it is none */
let readDelegate: () => Promise<Delegate | null>;
let readDelegates: () => Promise<Delegate[]>;
vi.mock(
	'#lib/state/index.js',
	() =>
		({
			delegates: {
				knownDelegatesLoading: false,
				knownDelegatesError: null,
				getKnownDelegatesForBranch: () => [
					{ groupName: 'Steady', strategy: { address: KNOWN, name: '', branches: ['ETH'] } }
				],
				readDelegate: () => readDelegate(),
				readDelegates: () => readDelegates()
			}
		}) satisfies StateMock
);

const { default: DelegateModal } = await import('#lib/components/delegation/DelegateModal.svelte');

let close = () => {};
const onSelectDelegate = vi.fn();

/** What the open picker shows, once `text` is typed into its search */
function open(text = '', loanDelegate: Address | null = null) {
	const target = document.createElement('div');
	document.body.appendChild(target);
	const modal = mount(DelegateModal, {
		target,
		props: { branchId: 0, visible: true, loanDelegate, onClose: vi.fn(), onSelectDelegate }
	});
	close = () => {
		unmount(modal);
		target.remove();
	};
	flushSync();
	const search = target.querySelector('input')!;
	search.value = text;
	search.dispatchEvent(new Event('input', { bubbles: true }));
	flushSync();
	return () => target.querySelector('.delegates-list')!.textContent!.replace(/\s+/g, ' ').trim();
}

beforeEach(() => {
	onSelectDelegate.mockReset();
	readDelegate = async () => null;
	readDelegates = async () => [delegateAt(KNOWN)];
});
afterEach(() => close());

describe('DelegateModal', () => {
	describe('a pasted address', () => {
		it('is no delegate once the chain has said so, and not while it is asked', async () => {
			let answer!: (delegate: null) => void;
			readDelegate = () => new Promise((resolve) => (answer = resolve));
			const shown = open(PASTED);
			await vi.waitFor(() => expect(shown()).toBe('Loading custom delegate...'));

			answer(null);
			await vi.waitFor(() => expect(shown()).toBe(`No delegates found matching "${PASTED}"`));
		});

		// It read as "No delegates found": of a delegate too, with the RPC down
		it('is not called no delegate when it could not be checked', async () => {
			readDelegate = async () => {
				throw new Error('no answer');
			};
			const shown = open(PASTED);

			await vi.waitFor(() => expect(shown()).toBe("Couldn't check this address. Trying again…"));
		});
	});

	it('shows no figures of a pasted address from the last time it was open', async () => {
		readDelegate = async () => delegateAt(PASTED);
		const shown = open(PASTED);
		await vi.waitFor(() => expect(shown()).toContain('Choose'));
		close();
		await new Promise((resolve) => setTimeout(resolve, 0));

		readDelegate = () => new Promise(() => {});
		expect(open(PASTED)()).toBe('Loading custom delegate...');
	});

	// It could be chosen: the page quoted a fee for the switch, and the contract
	// refused it after the review
	it('marks the delegate the loan is with, listed or pasted, and offers the others alone', async () => {
		readDelegate = async () => delegateAt(PASTED);
		const pasted = open(PASTED, getAddress(PASTED));
		await vi.waitFor(() => expect(pasted()).toContain('Your delegate'));
		expect(pasted()).not.toContain('Choose');
		close();

		const listed = open('', KNOWN);
		await vi.waitFor(() => expect(listed()).toContain('Your delegate'));
		expect(listed()).not.toContain('Choose');
		close();

		const other = open('', PASTED);
		await vi.waitFor(() => expect(other()).toContain('Choose'));
		expect(other()).not.toContain('Your delegate');
	});

	it('keeps saying the figures are missing while they are tried again', async () => {
		readDelegates = async () => {
			throw new Error('no answer');
		};
		const shown = open();
		await vi.waitFor(() => expect(shown()).toContain('Data unavailable'));

		const again = vi.fn(() => new Promise<Delegate[]>(() => {}));
		readDelegates = again;
		void invalidate();
		await vi.waitFor(() => expect(again).toHaveBeenCalled());
		flushSync();

		expect(shown()).toContain('Data unavailable');
		expect(shown()).not.toContain('Loading');
	});

	// The figures are read again each block: the list turned into "Loading..."
	// and back under the pointer
	it('keeps the delegates on screen while it reads them again', async () => {
		const shown = open();
		await vi.waitFor(() => expect(shown()).toContain('Steady'));
		const before = shown();

		const again = vi.fn(() => new Promise<Delegate[]>(() => {}));
		readDelegates = again;
		// As after a transaction; a new block does the same
		void invalidate();
		await vi.waitFor(() => expect(again).toHaveBeenCalled());
		flushSync();

		expect(shown()).toBe(before);
	});
});

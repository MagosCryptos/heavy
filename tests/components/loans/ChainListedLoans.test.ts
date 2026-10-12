import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';

/**
 * The notice shown while the account's loans come from the chain, and its
 * loan-id field for the ones the chain's listing missed.
 */

let troves: Record<string, unknown>;
let cleanup: (() => void) | null = null;

async function mountNotice(onadded?: (branchId: number, troveId: string) => void) {
	const { mount, unmount, flushSync } = await import('svelte');
	const Notice = (await import('#lib/components/loans/ChainListedLoans.svelte')).default;
	const target = document.createElement('div');
	document.body.appendChild(target);
	const component = mount(Notice, { target, props: { onadded } });
	flushSync();
	cleanup = () => {
		unmount(component);
		target.remove();
		cleanup = null;
	};
	return target;
}

function submit(target: HTMLElement, text: string) {
	const input = target.querySelector('input')!;
	input.value = text;
	input.dispatchEvent(new Event('input', { bubbles: true }));
	target.querySelector('form')!.dispatchEvent(new Event('submit', { cancelable: true }));
}

beforeEach(() => {
	vi.resetModules();
	troves = { source: 'chain', unlistedCount: 2, addTrove: vi.fn() };
	vi.doMock('#lib/stores/index.js', () => ({ troves }));
});

afterEach(() => {
	cleanup?.();
	vi.resetModules();
});

describe('ChainListedLoans', () => {
	it('shows nothing while the list comes from the subgraph', async () => {
		troves.source = 'subgraph';
		const target = await mountNotice();
		expect(target.textContent?.trim()).toBe('');
	});

	it('says the loans come from the chain, with no field when none is missing', async () => {
		troves.unlistedCount = 0;
		const target = await mountNotice();
		expect(target.textContent).toContain('your loans were looked up on the chain');
		expect(target.textContent).not.toContain("couldn't be listed");
		expect(target.querySelector('form')).toBeNull();
	});

	it('adds a loan by id and hands its branch and id on', async () => {
		vi.mocked(troves.addTrove as ReturnType<typeof vi.fn>).mockResolvedValue({
			kind: 'found',
			branchId: 2,
			troveId: 0x123n
		});
		const onadded = vi.fn();
		const target = await mountNotice(onadded);
		expect(target.textContent).toContain("2 of them couldn't be listed.");

		submit(target, ' 0x123 ');

		await vi.waitFor(() => expect(onadded).toHaveBeenCalledWith(2, '0x123'));
		expect(troves.addTrove).toHaveBeenCalledWith(' 0x123 ');
	});

	it.each([
		['notYours', 'That loan belongs to another account.'],
		['notFound', 'No loan has that ID.'],
		['closed', 'That loan is closed.'],
		['invalid', 'Enter a loan ID: 0x and hex digits, or a whole number.']
	])('says why for %s', async (kind, message) => {
		vi.mocked(troves.addTrove as ReturnType<typeof vi.fn>).mockResolvedValue({ kind });
		const onadded = vi.fn();
		const target = await mountNotice(onadded);

		submit(target, '0x123');

		await vi.waitFor(() => expect(target.textContent).toContain(message));
		expect(onadded).not.toHaveBeenCalled();
	});

	it('says so when the lookup fails', async () => {
		vi.mocked(troves.addTrove as ReturnType<typeof vi.fn>).mockRejectedValue(new Error('RPC'));
		vi.spyOn(console, 'error').mockImplementation(() => {});
		const target = await mountNotice();

		submit(target, '0x123');

		await vi.waitFor(() =>
			expect(target.textContent).toContain("Couldn't look the loan up. Try again.")
		);
	});
});

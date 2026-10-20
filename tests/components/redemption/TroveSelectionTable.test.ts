import { describe, it, expect, afterEach } from 'vitest';
import { mount, unmount, flushSync } from 'svelte';
import { SvelteSet } from 'svelte/reactivity';
import TroveSelectionTable from '#lib/components/redemption/TroveSelectionTable.svelte';
import type { TroveWithICR } from '#lib/internals/protocol/urgentRedemption.js';

const WAD = 10n ** 18n;

function trove(id: bigint, debt: bigint): TroveWithICR {
	return { troveId: id, debt: debt * WAD, coll: 2n * WAD, icr: 15n * 10n ** 17n } as TroveWithICR;
}

// The table edits the page's SvelteSet in place; these check the page sees
// each edit and the table re-renders from it.
describe('TroveSelectionTable', () => {
	let component: ReturnType<typeof mount> | undefined;

	afterEach(() => {
		if (component) unmount(component);
		component = undefined;
	});

	function render(selected = new SvelteSet<bigint>()) {
		const target = document.createElement('div');
		component = mount(TroveSelectionTable, {
			target,
			props: {
				troves: [trove(1n, 100n), trove(2n, 200n)],
				price: 2000n * WAD,
				symbol: 'ETH',
				selected
			}
		});
		const rows = () => Array.from(target.querySelectorAll<HTMLTableRowElement>('tbody tr'));
		const button = (text: string) =>
			Array.from(target.querySelectorAll('button')).find((b) => b.textContent?.includes(text))!;
		const totals = () => target.querySelector('.selection-totals')?.textContent ?? '';
		return { selected, rows, button, totals };
	}

	it('toggles a trove in the shared selection when its row is clicked', () => {
		const { selected, rows, totals } = render();

		rows()[0]!.click();
		flushSync();
		expect(selected.size).toBe(1);
		expect(rows()[0]!.classList.contains('selected')).toBe(true);
		expect(totals()).toContain('1 selected');

		rows()[0]!.click();
		flushSync();
		expect(selected.size).toBe(0);
		expect(totals()).toContain('0 selected');
	});

	it('selects the whole page and clears it again', () => {
		const { selected, button, totals } = render();

		button('Select all on page').click();
		flushSync();
		expect([...selected].sort()).toEqual([1n, 2n]);
		expect(totals()).toContain('2 selected');

		button('Clear selection').click();
		flushSync();
		expect(selected.size).toBe(0);
	});

	it('reflects changes the page makes to the set', () => {
		const selected = new SvelteSet<bigint>();
		const { totals } = render(selected);

		selected.add(2n);
		flushSync();
		expect(totals()).toContain('1 selected');

		selected.clear();
		flushSync();
		expect(totals()).toContain('0 selected');
	});

	// Each checkbox was announced only as "checkbox"
	it('names each checkbox after its trove', () => {
		const { rows } = render();
		const names = rows().map((row) =>
			row.querySelector('input[type="checkbox"]')?.getAttribute('aria-label')
		);
		expect(names).toEqual(['Select trove 0x0000…0002', 'Select trove 0x0000…0001']);
	});
});

import { describe, it, expect, vi, afterEach } from 'vitest';
import { mount, unmount, flushSync } from 'svelte';
import { holdLiquityStats } from '../../mocks/heldStores.js';

// Minimum collateral ratios that are not the protocol's, to see them used
vi.mock('#lib/internals/protocol/rules.js', async (importOriginal) => ({
	...(await importOriginal<typeof import('#lib/internals/protocol/rules.js')>()),
	getBranchMCR: (branchId: number) => (branchId === 0 ? 1.25 : 1.5)
}));

const { default: CollateralSelector } =
	await import('#lib/components/forms/CollateralSelector.svelte');

/**
 * The picker listed each collateral's maximum LTV from numbers typed into the
 * component (90.9% and 83.3%), apart from the branch's own minimum collateral
 * ratio the rest of the app measures risk by.
 */

let component: ReturnType<typeof mount> | null = null;

afterEach(() => {
	if (component) unmount(component);
	component = null;
});

describe('CollateralSelector maximum LTV', () => {
	it('is the reciprocal of each branch’s minimum collateral ratio', () => {
		const target = document.createElement('div');
		document.body.appendChild(target);
		// The picker shows the stats' rates too: held, they are not read
		holdLiquityStats();
		component = mount(CollateralSelector, { target, props: { value: 'ETH' } });
		target.querySelector<HTMLButtonElement>('.trigger')!.click();
		flushSync();

		const ltv = Object.fromEntries(
			[...target.querySelectorAll('.option')].map((option) => [
				option.querySelector('.option-symbol')?.textContent?.trim(),
				[...option.querySelectorAll('.option-meta span')]
					.map((el) => el.textContent?.trim())
					.find((text) => text?.startsWith('Max LTV'))
			])
		);
		// 1 / 1.25 for the ETH branch, 1 / 1.5 for the others
		expect(ltv).toEqual({
			ETH: 'Max LTV: 80.0%',
			rETH: 'Max LTV: 66.7%',
			wstETH: 'Max LTV: 66.7%'
		});
		target.remove();
	});
});

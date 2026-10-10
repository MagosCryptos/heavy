import { describe, it, expect, vi, afterEach } from 'vitest';
import { mount, unmount, flushSync } from 'svelte';
import CollateralSelector from '#lib/components/forms/CollateralSelector.svelte';
import { liquityStats } from '#lib/stores/index.js';
import type { BranchStats, LiquityStats } from '#lib/types/index.js';

describe('CollateralSelector', () => {
	it('renders with label', () => {
		const target = document.createElement('div');
		const component = mount(CollateralSelector, {
			target,
			props: {
				value: 'ETH',
				label: 'Select Collateral'
			}
		});

		const label = target.querySelector('.label');
		expect(label?.textContent).toBe('Select Collateral');

		unmount(component);
	});

	it('renders trigger button with selected value', () => {
		const target = document.createElement('div');
		const component = mount(CollateralSelector, {
			target,
			props: {
				value: 'ETH'
			}
		});

		const trigger = target.querySelector('.trigger');
		expect(trigger).toBeTruthy();

		const name = target.querySelector('.name');
		expect(name?.textContent).toBe('Ethereum');

		unmount(component);
	});

	it('renders container with correct class', () => {
		const target = document.createElement('div');
		const component = mount(CollateralSelector, {
			target,
			props: {
				value: 'ETH'
			}
		});

		const container = target.querySelector('.collateral-selector');
		expect(container).toBeTruthy();

		unmount(component);
	});

	it('displays selected collateral symbol', () => {
		const target = document.createElement('div');
		const component = mount(CollateralSelector, {
			target,
			props: {
				value: 'rETH'
			}
		});

		// The symbol is inside the .info container within the trigger
		const info = target.querySelector('.info');
		expect(info).toBeTruthy();
		expect(info?.textContent).toContain('rETH');

		unmount(component);
	});

	it('displays selected collateral name', () => {
		const target = document.createElement('div');
		const component = mount(CollateralSelector, {
			target,
			props: {
				value: 'wstETH'
			}
		});

		const name = target.querySelector('.name');
		expect(name?.textContent).toBe('Lido Staked ETH');

		unmount(component);
	});

	it('renders token icon for selected collateral', () => {
		const target = document.createElement('div');
		const component = mount(CollateralSelector, {
			target,
			props: {
				value: 'ETH'
			}
		});

		const icon = target.querySelector('.token-icon');
		expect(icon).toBeTruthy();

		unmount(component);
	});

	it('has aria attributes for accessibility', () => {
		const target = document.createElement('div');
		const component = mount(CollateralSelector, {
			target,
			props: {
				value: 'ETH'
			}
		});

		const trigger = target.querySelector('.trigger');
		expect(trigger?.getAttribute('aria-haspopup')).toBe('listbox');
		expect(trigger?.getAttribute('aria-expanded')).toBe('false');

		unmount(component);
	});

	it('can be disabled', () => {
		const target = document.createElement('div');
		const component = mount(CollateralSelector, {
			target,
			props: {
				value: 'ETH',
				disabled: true
			}
		});

		const trigger = target.querySelector('.trigger') as HTMLButtonElement;
		expect(trigger?.disabled).toBe(true);

		unmount(component);
	});

	describe('average rate', () => {
		afterEach(() => {
			liquityStats.stats = null;
		});

		function openOptions(target: HTMLElement): string[] {
			target.querySelector<HTMLButtonElement>('.trigger')!.click();
			flushSync();
			return [...target.querySelectorAll('.option-meta')].map((el) => el.textContent ?? '');
		}

		it('shows no rate until the stats have loaded', () => {
			// The picker used to show hardcoded "APR: 5.2% / 4.8% / 4.5%" figures
			const target = document.createElement('div');
			const component = mount(CollateralSelector, { target, props: { value: 'ETH' } });

			const metas = openOptions(target);
			expect(metas).toHaveLength(3);
			for (const meta of metas) {
				expect(meta).not.toMatch(/APR|rate/i);
			}

			unmount(component);
		});

		it("shows each branch's live average borrow rate", () => {
			const branch = (rate: string | null) =>
				({ interestRateAvg: rate === null ? null : BigInt(rate) }) as BranchStats;
			liquityStats.stats = {
				branch: {
					ETH: branch('34110998770071738'), // 3.41%
					WSTETH: branch('25225370702621225'), // 2.52%
					RETH: branch(null)
				}
			} as unknown as LiquityStats;

			const target = document.createElement('div');
			const component = mount(CollateralSelector, { target, props: { value: 'ETH' } });

			// Options are ETH, rETH, wstETH
			const [eth, reth, wsteth] = openOptions(target);
			expect(eth).toContain('Avg rate: 3.4%');
			expect(reth).not.toContain('rate');
			expect(wsteth).toContain('Avg rate: 2.5%');

			unmount(component);
		});
	});

	// The trigger was named by its label only, so the selected collateral was
	// never announced
	it('announces the label and the selected collateral', () => {
		const target = document.createElement('div');
		const component = mount(CollateralSelector, {
			target,
			props: { value: 'ETH', label: 'Collateral' }
		});

		const trigger = target.querySelector('.trigger')!;
		const name = trigger
			.getAttribute('aria-labelledby')!
			.split(' ')
			.map((id) => target.querySelector(`[id="${id}"]`)?.textContent?.replace(/\s+/g, ' ').trim())
			.join(' ');
		expect(name).toBe('Collateral Ethereum ETH');

		unmount(component);
	});
});

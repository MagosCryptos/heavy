import { describe, it, expect, afterEach, vi } from 'vitest';
import { mount, unmount, flushSync } from 'svelte';
import CollateralSelector from '#lib/components/forms/CollateralSelector.svelte';
import { liquityStats } from '#lib/state/index.js';
import { readLiquityStats } from '#lib/state/protocol/liquityStats.svelte.js';
import { emptyRead } from '#lib/web3state/testing.svelte.js';
import { settled } from '../../mocks/settled.js';

// The stats API's answer, as the state object reads it
const mockFetchJson = vi.fn();
vi.mock('#lib/utils/fetchJson.js', () => ({
	fetchJson: (...args: unknown[]) => mockFetchJson(...args)
}));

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
		afterEach(async () => {
			emptyRead(readLiquityStats, []);
			await vi.waitFor(() => expect(liquityStats.stats).toBeNull());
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

		it("shows each branch's live average borrow rate", async () => {
			mockFetchJson.mockResolvedValue({
				prices: {},
				branch: {
					WETH: { interest_rate_avg: '0.034110998770071738' }, // 3.41%
					WSTETH: { interest_rate_avg: '0.025225370702621225' }, // 2.52%
					RETH: {}
				}
			});
			// The picker shows the rates, which is what reads the stats
			const target = document.createElement('div');
			const component = mount(CollateralSelector, { target, props: { value: 'ETH' } });
			await settled();
			flushSync();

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

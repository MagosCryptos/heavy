import { describe, it, expect } from 'vitest';
import { mount, unmount } from 'svelte';
import TokenIcon from '#lib/components/ui/TokenIcon.svelte';

describe('TokenIcon', () => {
	it('renders with symbol', () => {
		const target = document.createElement('div');
		const component = mount(TokenIcon, {
			target,
			props: {
				symbol: 'ETH'
			}
		});

		const icon = target.querySelector('.token-icon');
		expect(icon).toBeTruthy();
		// TokenIcon shows first letter
		expect(icon?.textContent?.trim()).toBe('E');

		unmount(component);
	});

	it('renders first letter of symbol', () => {
		const symbols = ['ETH', 'rETH', 'wstETH', 'BOLD', 'LQTY'];
		const target = document.createElement('div');

		for (const symbol of symbols) {
			target.innerHTML = '';
			const component = mount(TokenIcon, {
				target,
				props: { symbol }
			});

			const icon = target.querySelector('.token-icon');
			expect(icon?.textContent?.trim()).toBe(symbol.charAt(0));

			unmount(component);
		}
	});

	it('has title attribute with symbol', () => {
		const target = document.createElement('div');
		const component = mount(TokenIcon, {
			target,
			props: {
				symbol: 'BOLD'
			}
		});

		const icon = target.querySelector('.token-icon');
		expect(icon?.getAttribute('title')).toBe('BOLD');

		unmount(component);
	});
});

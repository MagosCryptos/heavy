import { describe, it, expect } from 'vitest';
import { mount, unmount } from 'svelte';
import TokenAmount from '#lib/components/display/TokenAmount.svelte';

describe('TokenAmount', () => {
	it('renders value and symbol', () => {
		const target = document.createElement('div');
		const component = mount(TokenAmount, {
			target,
			props: {
				value: 10.5,
				symbol: 'ETH'
			}
		});

		expect(target.textContent).toContain('10.5');
		expect(target.textContent).toContain('ETH');

		unmount(component);
	});

	it('shows the token icon unless showIcon is false', () => {
		const target = document.createElement('div');
		const shown = mount(TokenAmount, { target, props: { value: 100, symbol: 'BOLD' } });
		expect(target.querySelectorAll('.token-icon')).toHaveLength(1);
		unmount(shown);

		const hidden = mount(TokenAmount, {
			target,
			props: { value: 100, symbol: 'BOLD', showIcon: false }
		});
		expect(target.querySelectorAll('.token-icon')).toHaveLength(0);
		unmount(hidden);
	});

	it('applies decimals formatting', () => {
		const target = document.createElement('div');
		const component = mount(TokenAmount, {
			target,
			props: {
				value: 1.23456789,
				symbol: 'ETH',
				decimals: 4
			}
		});

		expect(target.textContent).toContain('1.2346');

		unmount(component);
	});

	it('displays symbol text', () => {
		const target = document.createElement('div');
		const component = mount(TokenAmount, {
			target,
			props: {
				value: 25000,
				symbol: 'LQTY'
			}
		});

		expect(target.querySelector('.main')?.textContent).toContain('25,000');
		expect(target.querySelector('.main')?.textContent).toContain('LQTY');

		unmount(component);
	});
});

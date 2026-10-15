import { describe, it, expect, vi } from 'vitest';
import { mount, unmount } from 'svelte';
import AmountInput from '#lib/components/forms/AmountInput.svelte';

describe('AmountInput', () => {
	it('renders with label', () => {
		const target = document.createElement('div');
		const component = mount(AmountInput, {
			target,
			props: {
				label: 'Deposit Amount',
				symbol: 'ETH',
				value: ''
			}
		});

		const label = target.querySelector('.label');
		expect(label?.textContent).toBe('Deposit Amount');

		unmount(component);
	});

	it('renders token symbol', () => {
		const target = document.createElement('div');
		const component = mount(AmountInput, {
			target,
			props: {
				symbol: 'ETH',
				value: ''
			}
		});

		// Symbol is inside .token container
		const token = target.querySelector('.token');
		expect(token).toBeTruthy();
		expect(token?.textContent).toContain('ETH');

		unmount(component);
	});

	it('displays input value', () => {
		const target = document.createElement('div');
		const component = mount(AmountInput, {
			target,
			props: {
				symbol: 'ETH',
				value: '10.5'
			}
		});

		const input = target.querySelector('input') as HTMLInputElement;
		expect(input?.value).toBe('10.5');

		unmount(component);
	});

	it('renders max button when maxValue is provided', () => {
		const target = document.createElement('div');
		const component = mount(AmountInput, {
			target,
			props: {
				symbol: 'ETH',
				value: '',
				maxValue: '100'
			}
		});

		const maxButton = target.querySelector('.max-button');
		expect(maxButton).toBeTruthy();
		expect(maxButton?.textContent).toBe('Max');

		unmount(component);
	});

	it('does not render max button when maxValue is not provided', () => {
		const target = document.createElement('div');
		const component = mount(AmountInput, {
			target,
			props: {
				symbol: 'ETH',
				value: ''
			}
		});

		const maxButton = target.querySelector('.max-button');
		expect(maxButton).toBeFalsy();

		unmount(component);
	});

	it('renders secondary value when provided', () => {
		const target = document.createElement('div');
		const component = mount(AmountInput, {
			target,
			props: {
				symbol: 'ETH',
				value: '10',
				secondaryValue: '$25,000'
			}
		});

		const secondary = target.querySelector('.secondary');
		expect(secondary?.textContent).toBe('$25,000');

		unmount(component);
	});

	it('applies placeholder', () => {
		const target = document.createElement('div');
		const component = mount(AmountInput, {
			target,
			props: {
				symbol: 'ETH',
				value: '',
				placeholder: '0.00'
			}
		});

		const input = target.querySelector('input') as HTMLInputElement;
		expect(input?.placeholder).toBe('0.00');

		unmount(component);
	});

	// "1,000" is 1.000, which the field sends as 1
	describe('how the text is read', () => {
		const hint = (value: string, error = '') => {
			const target = document.createElement('div');
			const component = mount(AmountInput, { target, props: { symbol: 'WETH', value, error } });
			const reading = target.querySelector('.reading');
			const input = target.querySelector('input')!;
			const result = {
				text: reading?.textContent?.trim() ?? null,
				described: input.getAttribute('aria-describedby'),
				id: reading?.id ?? null
			};
			unmount(component);
			return result;
		};

		it('says how a thousands-looking amount is read', () => {
			const shown = hint('1,000');
			expect(shown.text).toBe('Reads as 1 WETH');
			expect(shown.described).toBe(shown.id);
			expect(hint('12.345').text).toBe('Reads as 12.345 WETH');
		});

		it('says nothing for an amount that reads as it looks', () => {
			expect(hint('1').text).toBeNull();
			expect(hint('1.5').text).toBeNull();
			expect(hint('1').described).toBeNull();
		});

		it('leaves the field’s own error to speak alone', () => {
			expect(hint('1,000', 'Insufficient WETH balance').text).toBeNull();
		});
	});
});

import { describe, it, expect } from 'vitest';
import { mount, unmount } from 'svelte';
import Amount from '#lib/components/display/Amount.svelte';

describe('Amount', () => {
	it('renders numeric value', () => {
		const target = document.createElement('div');
		const component = mount(Amount, {
			target,
			props: {
				value: 1234.56
			}
		});

		// toLocaleString adds thousands separators
		expect(target.textContent).toContain('1,234.56');

		unmount(component);
	});

	it('applies decimals formatting', () => {
		const target = document.createElement('div');
		const component = mount(Amount, {
			target,
			props: {
				value: 1234.5678,
				decimals: 2
			}
		});

		expect(target.textContent).toContain('1,234.57');

		unmount(component);
	});

	it('renders prefix', () => {
		const target = document.createElement('div');
		const component = mount(Amount, {
			target,
			props: {
				value: 100,
				prefix: '$'
			}
		});

		expect(target.textContent).toContain('$');
		expect(target.textContent).toContain('100');

		unmount(component);
	});

	it('renders suffix', () => {
		const target = document.createElement('div');
		const component = mount(Amount, {
			target,
			props: {
				value: 5.5,
				suffix: '%'
			}
		});

		expect(target.textContent).toContain('5.50');
		expect(target.textContent).toContain('%');

		unmount(component);
	});

	it('renders both prefix and suffix', () => {
		const target = document.createElement('div');
		const component = mount(Amount, {
			target,
			props: {
				value: 100,
				prefix: '~',
				suffix: ' ETH'
			}
		});

		expect(target.textContent).toContain('~');
		expect(target.textContent).toContain('100');
		expect(target.textContent).toContain('ETH');

		unmount(component);
	});

	it('handles zero value', () => {
		const target = document.createElement('div');
		const component = mount(Amount, {
			target,
			props: {
				value: 0
			}
		});

		expect(target.textContent).toContain('0.00');

		unmount(component);
	});

	it('handles large numbers', () => {
		const target = document.createElement('div');
		const component = mount(Amount, {
			target,
			props: {
				value: 1000000
			}
		});

		// toLocaleString adds thousands separators
		expect(target.textContent).toContain('1,000,000.00');

		unmount(component);
	});

	it('handles negative numbers', () => {
		const target = document.createElement('div');
		const component = mount(Amount, {
			target,
			props: {
				value: -50.5,
				decimals: 1
			}
		});

		expect(target.textContent).toContain('-50.5');

		unmount(component);
	});
	// A bigint used to be converted to a float at every call site, and a
	// positive amount under a cent showed as 0.00, the same as nothing
	describe('raw bigints', () => {
		function render(props: Record<string, unknown>) {
			const target = document.createElement('div');
			const component = mount(Amount, { target, props: props as never });
			const span = target.querySelector('.amount') as HTMLElement;
			return { text: target.textContent!.replace(/\s+/g, ''), title: span.title, component };
		}

		it('shows dust as <0.01 with the full amount on hover', () => {
			const { text, title, component } = render({ value: 4_000_000_000_000_000n, decimals: 2 });
			expect(text).toBe('<0.01');
			expect(title).toBe('0.004');
			unmount(component);
		});

		it('puts the < before a prefix, and the prefix and suffix in the title', () => {
			const { text, title, component } = render({
				value: 4_000_000_000_000_000n,
				prefix: '$',
				suffix: ' BOLD'
			});
			expect(text).toBe('<$0.01BOLD');
			expect(title).toBe('$0.004 BOLD');
			unmount(component);
		});

		it('shows zero as 0.00', () => {
			const { text, title, component } = render({ value: 0n });
			expect(text).toBe('0.00');
			expect(title).toBe('0');
			unmount(component);
		});

		it('formats exactly, past float precision', () => {
			const { text, component } = render({
				value: 9_007_199_254_740_993n * 10n ** 18n,
				decimals: 0
			});
			expect(text).toBe('9,007,199,254,740,993');
			unmount(component);
		});

		it('reads other units', () => {
			const { text, component } = render({
				value: 1_425_000000000000000n,
				units: 16,
				decimals: 1,
				suffix: '%'
			});
			expect(text).toBe('142.5%');
			unmount(component);
		});

		it('gives a number no title', () => {
			const { title, component } = render({ value: 1.5 });
			expect(title).toBe('');
			unmount(component);
		});
	});

	it('shows an unknown value as "—", without its prefix or suffix', () => {
		const target = document.createElement('div');
		const component = mount(Amount, {
			target,
			props: { value: null, prefix: '$', suffix: ' BOLD' }
		});
		expect(target.textContent!.trim()).toBe('—');
		unmount(component);
	});
});

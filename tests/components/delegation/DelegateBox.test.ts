import { describe, it, expect, vi } from 'vitest';
import { mount, unmount } from 'svelte';
import DelegateBox from '#lib/components/delegation/DelegateBox.svelte';
import type { Delegate } from '#lib/types/index.js';

const delegate: Delegate = {
	id: '0:0x1111111111111111111111111111111111111111',
	address: '0x1111111111111111111111111111111111111111',
	name: 'Strategy',
	interestRate: 50000000000000000n,
	fee: 0.01,
	boldAmount: 1_000_000n * 10n ** 18n,
	constraints: {
		minInterestRate: 10000000000000000n,
		maxInterestRate: 100000000000000000n,
		minInterestRateChangePeriod: 3600n
	}
};

function render(url: string | undefined) {
	const target = document.createElement('div');
	const component = mount(DelegateBox, {
		target,
		props: { delegate, branchId: 0, onSelect: vi.fn(), url }
	});
	return { target, component };
}

describe('DelegateBox link', () => {
	it('links the name to an https URL', () => {
		const { target, component } = render('https://bolder.cash/');
		const link = target.querySelector<HTMLAnchorElement>('a.delegate-link');
		expect(link?.getAttribute('href')).toBe('https://bolder.cash/');
		unmount(component);
	});

	it('shows the name without a link for a javascript: URL', () => {
		const { target, component } = render('javascript:alert(document.cookie)');
		expect(target.querySelector('a')).toBeNull();
		expect(target.querySelector('.delegate-name')?.textContent).toContain('Strategy');
		unmount(component);
	});
});

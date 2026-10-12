import { describe, it, expect } from 'vitest';
import { mount, unmount } from 'svelte';
import RiskBadge from '#lib/components/display/RiskBadge.svelte';

describe('RiskBadge', () => {
	it('renders low risk level', () => {
		const target = document.createElement('div');
		const component = mount(RiskBadge, {
			target,
			props: {
				level: 'low'
			}
		});

		const badge = target.querySelector('.risk-badge');
		expect(badge?.textContent).toContain('Low Risk');
		expect(badge?.classList.contains('low')).toBe(true);

		unmount(component);
	});

	it('renders medium risk level', () => {
		const target = document.createElement('div');
		const component = mount(RiskBadge, {
			target,
			props: {
				level: 'medium'
			}
		});

		const badge = target.querySelector('.risk-badge');
		expect(badge?.textContent).toContain('Medium Risk');
		expect(badge?.classList.contains('medium')).toBe(true);

		unmount(component);
	});

	it('renders high risk level', () => {
		const target = document.createElement('div');
		const component = mount(RiskBadge, {
			target,
			props: {
				level: 'high'
			}
		});

		const badge = target.querySelector('.risk-badge');
		expect(badge?.textContent).toContain('High Risk');
		expect(badge?.classList.contains('high')).toBe(true);

		unmount(component);
	});

	it('renders critical risk level', () => {
		const target = document.createElement('div');
		const component = mount(RiskBadge, {
			target,
			props: {
				level: 'critical'
			}
		});

		const badge = target.querySelector('.risk-badge');
		expect(badge?.textContent).toContain('Critical');
		expect(badge?.classList.contains('critical')).toBe(true);

		unmount(component);
	});

	// The dashboard shows the badge as a bare coloured dot
	it('still names the level when the label is hidden', () => {
		const target = document.createElement('div');
		const component = mount(RiskBadge, { target, props: { level: 'high', showLabel: false } });

		const hidden = target.querySelector('.visually-hidden');
		expect(hidden?.textContent).toBe('High Risk');
		expect(target.querySelector('.label')).toBeNull();
		expect(target.querySelector('.dot')?.getAttribute('aria-hidden')).toBe('true');

		unmount(component);
	});

	// The borrow page showed two identical "Low Risk" badges, one for
	// liquidation and one for redemption
	it('says which risk it is', () => {
		const target = document.createElement('div');
		const a = mount(RiskBadge, { target, props: { level: 'low', kind: 'liquidation' } });
		const b = mount(RiskBadge, { target, props: { level: 'high', kind: 'redemption' } });

		const labels = [...target.querySelectorAll('.label')].map((el) => el.textContent);
		expect(labels).toEqual(['Low liquidation risk', 'High redemption risk']);

		unmount(a);
		unmount(b);
	});
	// Before → after rows repeated "Low liquidation risk" twice under a
	// "Risk Level" label, and the second badge wrapped to its own line
	it('shows only the level when brief, and still reads out the risk', () => {
		const target = document.createElement('div');
		const component = mount(RiskBadge, {
			target,
			props: { level: 'low', kind: 'liquidation', brief: true }
		});
		expect(target.querySelector('.label')?.textContent).toBe('Low');
		expect(target.querySelector('.visually-hidden')?.textContent).toBe('liquidation risk');
		unmount(component);
	});
});

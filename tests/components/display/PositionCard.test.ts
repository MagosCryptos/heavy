import { describe, it, expect, vi } from 'vitest';
import { mount, unmount } from 'svelte';
import PositionCard from '#lib/components/display/PositionCard.svelte';

type Props = Record<string, unknown>;

function render(props: Props) {
	const target = document.createElement('div');
	const component = mount(PositionCard, { target, props: props as never });
	const stats = Object.fromEntries(
		[...target.querySelectorAll('.values, .stat')].map((row) => [
			row.querySelector('.label, .stat-label')?.textContent?.trim(),
			row
				.querySelector('.value, .stat-value')
				?.textContent?.replace(/\s+/g, ' ')
				.replace(' %', '%') // Amount's suffix is a separate span
				.trim()
		])
	);
	return { target, stats, done: () => unmount(component) };
}

const borrow = {
	type: 'borrow',
	collateralSymbol: 'WSTETH',
	collateralAmount: 5.25,
	debtAmount: 10_000,
	ltv: 61.27,
	interestRate: 5.5,
	riskLevel: 'medium'
};

const earn = {
	type: 'earn',
	collateralSymbol: 'RETH',
	depositAmount: 5000,
	apr: 8.5,
	earnedAmount: 0.125
};

describe('PositionCard', () => {
	describe('borrow type', () => {
		it('shows the collateral, debt, LTV and rate', () => {
			const { target, stats, done } = render(borrow);

			expect(target.querySelector('.type-badge')?.textContent?.trim()).toBe('Borrow Position');
			expect(stats).toEqual({
				Collateral: '5.2500 WSTETH',
				Debt: '10,000.00 BOLD',
				LTV: '61.3%',
				Interest: '5.50%'
			});
			done();
		});

		it('names the liquidation risk for screen readers', () => {
			const { target, done } = render(borrow);

			expect(target.querySelector('.risk-badge')?.textContent?.trim()).toBe(
				'Medium liquidation risk'
			);
			done();
		});

		// No price: neither figure can be computed, and zero would read as safe
		it('shows an unknown LTV as "—" and no risk badge', () => {
			const { target, stats, done } = render({ ...borrow, ltv: null, riskLevel: null });

			expect(stats.LTV).toBe('—');
			expect(target.querySelector('.risk-badge')).toBeNull();
			done();
		});
	});

	describe('earn type', () => {
		it('shows the deposit, pool, gains and APR', () => {
			const { target, stats, done } = render(earn);

			expect(target.querySelector('.type-badge')?.textContent?.trim()).toBe('Earn Position');
			expect(stats).toEqual({
				Deposited: '5,000.00 BOLD',
				Pool: 'RETH',
				Earned: '0.1250 RETH',
				APR: '8.50%'
			});
			expect(target.querySelector('.risk-badge')).toBeNull();
			done();
		});

		it('shows an unknown APR as "—", not 0%', () => {
			const { stats, done } = render({ ...earn, apr: null });

			expect(stats.APR).toBe('—');
			done();
		});
	});

	describe('stake type', () => {
		it('displays staked amount', () => {
			const target = document.createElement('div');
			const component = mount(PositionCard, {
				target,
				props: {
					type: 'stake',
					depositAmount: 25000,
					earnedAmount: 500
				}
			});

			expect(target.textContent).toContain('Staked');
			expect(target.textContent).toContain('LQTY');

			unmount(component);
		});

		it('displays voting power', () => {
			const target = document.createElement('div');
			const component = mount(PositionCard, {
				target,
				props: {
					type: 'stake',
					depositAmount: 25000,
					earnedAmount: 500
				}
			});

			expect(target.textContent).toContain('Voting Power');

			unmount(component);
		});
	});

	it('is a link only when given an href', () => {
		const linked = render({ ...borrow, href: '/loan/?coll=1&trove=123' });
		expect(linked.target.querySelector('a.position-card')?.getAttribute('href')).toBe(
			'/loan/?coll=1&trove=123'
		);
		linked.done();

		const plain = render(borrow);
		expect(plain.target.querySelector('a')).toBeNull();
		plain.done();
	});
});

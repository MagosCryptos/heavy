import { describe, it, expect } from 'vitest';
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
	// A position wears its operation's theme wherever it is listed: the
	// dashboard and the account page are main's
	it('names its operation’s theme', () => {
		const themeOf = (type: string) => {
			const { target, done } = render({ type });
			const theme = target.querySelector<HTMLElement>('.position-card')?.dataset.theme;
			done();
			return theme;
		};

		expect(themeOf('borrow')).toBe('borrow');
		expect(themeOf('earn')).toBe('earn');
		expect(themeOf('sbold')).toBe('earn');
		expect(themeOf('stake')).toBe('stake');
	});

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

		// The pill was a colour, with its word only for a screen reader
		it('says the liquidation risk in words on the card', () => {
			const { target, done } = render(borrow);

			expect(target.querySelector('.risk-badge .label')?.textContent?.trim()).toBe('Medium');
			done();
		});

		// A page that gives no LTV or risk had them read as 0% and "Low risk"
		it('leaves LTV and risk unknown unless the page gives them', () => {
			const { type, collateralSymbol, collateralAmount, debtAmount, interestRate } = borrow;
			const { target, stats, done } = render({
				type,
				collateralSymbol,
				collateralAmount,
				debtAmount,
				interestRate
			});

			expect(stats.LTV).toBe('—');
			expect(target.querySelector('.risk-badge')).toBeNull();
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

		// The ETH pool pays WETH: the page says what the earned amount is paid in
		it('names the earned amount in the token the page gives, the pool by its own', () => {
			const { stats, done } = render({ ...earn, collateralSymbol: 'ETH', earnedSymbol: 'WETH' });

			expect(stats).toMatchObject({ Pool: 'ETH', Earned: '0.1250 WETH' });
			done();
		});

		it('shows an unknown APR as "—", not 0%', () => {
			const { stats, done } = render({ ...earn, apr: null });

			expect(stats.APR).toBe('—');
			done();
		});

		it('leaves the APR unknown unless the page gives one', () => {
			const { apr: _apr, ...withoutApr } = earn;
			const { stats, done } = render(withoutApr);

			expect(stats.APR).toBe('—');
			done();
		});
	});

	// The pages the cards lead to show them rounded down, beside their fields
	it('shows no more than is held of a deposit, a stake or sBOLD', () => {
		const held = 100_996n * 10n ** 15n;
		for (const [props, label, shown] of [
			[{ ...earn, depositAmount: held }, 'Deposited', '100.99 BOLD'],
			[{ type: 'stake', staked: held }, 'Staked', '100.99 LQTY'],
			[{ type: 'sbold', shares: held }, 'Shares', '100.99 sBOLD']
		] as const) {
			const { stats, done } = render(props);
			expect(stats[label]).toBe(shown);
			done();
		}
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

	describe('stake type', () => {
		const stake = {
			type: 'stake',
			staked: 1234n * 10n ** 18n,
			votingPowerShare: 0.42,
			rewards: { lusd: 12n * 10n ** 18n, eth: 10n ** 16n }
		};

		it('shows the stake, its voting power and rewards', () => {
			const { target, stats, done } = render(stake);

			expect(target.querySelector('.type-badge')?.textContent?.trim()).toBe('LQTY Stake');
			expect(stats).toEqual({
				Staked: '1,234.00 LQTY',
				'Voting power': '0.42%',
				Rewards: '12.00 LUSD · 0.0100 ETH'
			});
			done();
		});

		it('shows unknown voting power and rewards as "—"', () => {
			const { stats, done } = render({ ...stake, votingPowerShare: null, rewards: null });

			expect(stats['Voting power']).toBe('—');
			expect(stats.Rewards).toBe('—');
			done();
		});
	});

	it('shows an sBOLD deposit and its shares', () => {
		const { target, stats, done } = render({
			type: 'sbold',
			boldValue: 100n * 10n ** 18n,
			shares: 90n * 10n ** 18n
		});

		expect(target.querySelector('.type-badge')?.textContent?.trim()).toBe('sBOLD Deposit');
		expect(stats).toEqual({ Deposited: '100.00 BOLD', Shares: '90.00 sBOLD' });
		done();
	});

	it('shows a status tag beside the type', () => {
		const { target, done } = render({ ...borrow, tag: 'Redeemed' });

		expect(target.querySelector('.tag')?.textContent?.trim()).toBe('Redeemed');
		done();
	});

	// Another account's loan links to the explorer
	it('opens an external link in a new tab, without an opener', () => {
		const { target, done } = render({
			...borrow,
			href: 'https://etherscan.io/nft/0x1/2',
			external: true
		});

		const link = target.querySelector('a.position-card');
		expect(link?.getAttribute('target')).toBe('_blank');
		expect(link?.getAttribute('rel')).toBe('noopener noreferrer');
		expect(target.querySelector('.external')?.textContent?.trim()).toBe('Explorer ↗');
		done();
	});
});

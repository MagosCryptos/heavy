import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import type { FormattedTrove } from '#lib/graphql/index.js';

/**
 * The dashboard's loan cards rate risk on the same MCR-relative scale as
 * the loan pages. They had a collateral-ratio scale of their own (200% /
 * 150%), read from a ratio that was null without a price, so a card with
 * no price showed "LTV 0.0%" and a medium-risk dot.
 */

const ACCOUNT = '0x1111111111111111111111111111111111111111' as const;
const WAD = 10n ** 18n;

// 5 wstETH against 8,500 BOLD
const trove: FormattedTrove = {
	id: '1:42',
	troveId: '42',
	collateralIndex: 1,
	collateralSymbol: 'WSTETH',
	status: 'active',
	deposit: 5n * WAD,
	debt: 8500n * WAD,
	interestRate: 55_000000000000000n,
	interestRatePercent: 5.5,
	collateralRatio: null,
	isInBatch: false,
	batchManager: null,
	createdAt: new Date(0),
	updatedAt: new Date(0),
	mightBeLeveraged: false,
	isZombie: false,
	lastInterestRateAdjTime: 0n
};

let price: number | undefined;
let stale: string[] = [];
let trovesError: Error | null = null;
let activeTroves: FormattedTrove[] = [];
let cleanup: (() => void) | null = null;

const MOUNT_TEST_TIMEOUT = 30_000;

async function mountPage() {
	const { mount, unmount, flushSync } = await import('svelte');
	const Page = (await import('../../../src/routes/+page.svelte')).default;
	const target = document.createElement('div');
	document.body.appendChild(target);
	const component = mount(Page, { target, props: {} });
	flushSync();
	cleanup = () => {
		unmount(component);
		target.remove();
		cleanup = null;
	};
	return target;
}

function loanCard(target: HTMLElement) {
	const card = [...target.querySelectorAll('.position-card')].find((el) =>
		el.textContent?.includes('Borrow Position')
	);
	if (!card) throw new Error('no loan card');
	return card;
}

function ltv(card: Element) {
	const stat = [...card.querySelectorAll('.stat')].find(
		(el) => el.querySelector('.stat-label')?.textContent?.trim() === 'LTV'
	);
	return stat?.querySelector('.stat-value')?.textContent?.replace(/\s+/g, '');
}

describe('dashboard loan cards', () => {
	beforeEach(() => {
		vi.resetModules();
		price = undefined;
		stale = [];
		trovesError = null;
		activeTroves = [trove];

		vi.doMock('#lib/stores/index.js', () => ({
			wallet: {
				address: ACCOUNT,
				isConnected: true,
				connect: vi.fn(),
				onContextChange: () => () => {}
			},
			positions: {
				earnPositions: [],
				earnLoading: false,
				fetchEarnPositions: vi.fn(),
				clear: vi.fn()
			},
			prices: {
				loading: false,
				get formattedPrices() {
					return { ETH: price, WSTETH: price, RETH: price };
				},
				getPrice: () => price,
				isStale: (symbol: string) => stale.includes(symbol)
			},
			pools: {
				getPool: () => undefined,
				isBranchShielded: () => false,
				shieldedBranches: []
			},
			troves: {
				get activeTroves() {
					return activeTroves;
				},
				get error() {
					return trovesError;
				},
				loading: false,
				fetchTroves: vi.fn(),
				clear: vi.fn()
			},
			protocolStats: {
				loading: false,
				stats: null,
				formattedTotalDebt: null,
				fetchStats: vi.fn(),
				getBranchStats: () => null,
				getFormattedBranchDebt: () => null
			},
			liquityStats: {
				fetchStats: vi.fn(),
				getAvgInterestRate: () => null,
				getSpApy: () => null,
				getSpApy7d: () => null
			}
		}));
	});

	afterEach(() => {
		cleanup?.();
		vi.resetModules();
	});

	it(
		'shows LTV and risk as unknown without a price',
		async () => {
			const card = loanCard(await mountPage());

			expect(ltv(card)).toBe('—');
			expect(card.querySelector('.risk-badge')).toBeNull();
		},
		MOUNT_TEST_TIMEOUT
	);

	// A lastGoodPrice fallback looked the same as the oracle's current price
	it(
		'marks a price that is the last one recorded, not the oracle’s current one',
		async () => {
			price = 2000;
			stale = ['WSTETH'];
			const target = await mountPage();

			const rows = [...target.querySelectorAll('tbody tr')].map((row) =>
				row.textContent?.replace(/\s+/g, ' ')
			);
			expect(rows.filter((row) => row?.includes('last recorded'))).toHaveLength(1);
			expect(rows.find((row) => row?.includes('Lido Staked ETH'))).toContain('last recorded');
		},
		MOUNT_TEST_TIMEOUT
	);

	// A failed subgraph query rendered as "You don't have any positions yet"
	it(
		'says the loans couldn’t be loaded instead of saying there are none',
		async () => {
			trovesError = new Error('subgraph unavailable');
			activeTroves = [];
			const target = await mountPage();

			expect(target.textContent).toContain("Your loans couldn't be loaded");
			expect(target.textContent).not.toContain("You don't have any positions yet");
		},
		MOUNT_TEST_TIMEOUT
	);

	// With no stats figure the pool table showed "0.0%"
	it(
		'shows a pool APR the stats don’t have as "—"',
		async () => {
			const target = await mountPage();

			const row = [...target.querySelectorAll('tbody tr')].find((el) =>
				el.textContent?.includes('ETH Stability Pool')
			);
			const cells = [...row!.querySelectorAll('td')].map((td) => td.textContent?.trim());
			expect(cells.slice(1, 3)).toEqual(['—', '—']);
		},
		MOUNT_TEST_TIMEOUT
	);

	// 84.2% LTV is past the 83.3% wstETH maximum
	it(
		'rates a loan past the wstETH maximum critical',
		async () => {
			price = 2020;
			const card = loanCard(await mountPage());

			expect(ltv(card)).toBe('84.2%');
			expect(card.querySelector('.risk-badge')?.classList.contains('critical')).toBe(true);
		},
		MOUNT_TEST_TIMEOUT
	);
});

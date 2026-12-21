import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import type { createReactiveWallet } from '../../mocks/reactiveWallet.svelte.js';
import type { StateMock } from '../../mocks/stateMock.js';
import type { CollateralSymbol } from '#lib/types/index.js';

/**
 * The earn overview fetched the user's deposits on mount only: after an
 * account switch it went on showing the previous account's deposits, and
 * after a connect it showed none.
 */

const A = '0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa' as const;

let wallet: ReturnType<typeof createReactiveWallet>;
let refreshDeposits: ReturnType<typeof vi.fn>;
let earnError: Error | null;
let cleanup: (() => void) | null = null;

// Mounting a route page pulls the whole component tree.
const MOUNT_TEST_TIMEOUT = 30_000;

async function mountPage() {
	const { mount, unmount, flushSync } = await import('svelte');
	const Page = (await import('../../../src/routes/earn/+page.svelte')).default;
	const target = document.createElement('div');
	document.body.appendChild(target);
	const component = mount(Page, { target, props: {} });
	flushSync();
	cleanup = () => {
		unmount(component);
		target.remove();
		cleanup = null;
	};
	return flushSync;
}

describe('earn overview: deposits follow the account', () => {
	beforeEach(async () => {
		vi.resetModules();
		// Imported after the reset, so its state and the page share one Svelte
		// runtime and the page's effects can track it
		const { createReactiveWallet } = await import('../../mocks/reactiveWallet.svelte.js');
		wallet = createReactiveWallet(A);
		refreshDeposits = vi.fn();
		earnError = null;
		vi.doMock(
			'#lib/state/index.js',
			() =>
				({
					wallet,
					positions: {
						get earnError() {
							return earnError;
						},
						refresh: refreshDeposits,
						getEarnPosition: () => undefined
					},
					liquityStats: {
						loading: false,
						stats: null,
						getSpApy: () => null,
						getSpApy7d: () => null
					},
					pools: { loading: false, getPool: () => undefined },
					sbold: {}
				}) satisfies StateMock
		);
	});

	afterEach(() => {
		cleanup?.();
		vi.resetModules();
	});

	// A deposit that couldn't be read looked like no deposit: "—" and "Deposit"
	it(
		'says the deposits couldn’t be loaded, and reads them again on Retry',
		async () => {
			earnError = new Error('rpc down');
			await mountPage();
			expect(document.body.textContent).toContain('Couldn’t load your stability pool deposits');

			const reads = refreshDeposits.mock.calls.length;
			[...document.querySelectorAll('button')]
				.find((b) => b.textContent?.trim() === 'Retry')!
				.click();

			expect(refreshDeposits.mock.calls.length).toBe(reads + 1);
		},
		MOUNT_TEST_TIMEOUT
	);

	// Each card was a link with a Button inside: two focus stops for one
	// action, and a button nested in a link is invalid HTML
	it(
		'gives each pool card one focus stop',
		async () => {
			await mountPage();
			const cards = [...document.querySelectorAll<HTMLAnchorElement>('a.pool-card')];
			expect(cards.length).toBeGreaterThan(0);
			for (const card of cards) {
				expect(card.querySelectorAll('button, a, input, [tabindex]')).toHaveLength(0);
				expect(card.querySelector('.card-action')?.textContent?.trim()).toBe('Deposit');
			}
		},
		MOUNT_TEST_TIMEOUT
	);
});

describe('earn overview: what a pool’s card shows', () => {
	const WAD = 10n ** 18n;
	const NO_POSITION = { deposit: 0n, initialDeposit: 0n, collGain: 0n, yieldGain: 0n };
	let positions: Partial<Record<CollateralSymbol, Partial<typeof NO_POSITION>>>;
	let averages: Partial<Record<CollateralSymbol, number>>;
	let statsLoading: boolean;
	let poolsLoading: boolean;

	beforeEach(async () => {
		vi.resetModules();
		const { createReactiveWallet } = await import('../../mocks/reactiveWallet.svelte.js');
		wallet = createReactiveWallet(A);
		positions = {};
		averages = { ETH: 3.5, WSTETH: 5.9, RETH: 7.5 };
		statsLoading = false;
		poolsLoading = false;
		vi.doMock(
			'#lib/state/index.js',
			() =>
				({
					wallet,
					positions: {
						refresh: vi.fn(),
						getEarnPosition: (symbol: CollateralSymbol) => {
							const held = positions[symbol];
							return held && { branchId: BRANCH_ID[symbol], symbol, ...NO_POSITION, ...held };
						}
					},
					liquityStats: {
						get loading() {
							return statsLoading;
						},
						stats: null,
						// The rate at this moment, which the card doesn't show
						getSpApy: () => 1.7,
						getSpApy7d: (symbol: CollateralSymbol) => averages[symbol] ?? null
					},
					pools: {
						get loading() {
							return poolsLoading;
						},
						getPool: (symbol: CollateralSymbol) => ({ totalDeposits: DEPOSITS[symbol] })
					},
					sbold: {}
				}) satisfies StateMock
		);
	});

	afterEach(() => {
		cleanup?.();
		vi.resetModules();
	});

	const BRANCH_ID = { ETH: 0, WSTETH: 1, RETH: 2 } as const;
	const DEPOSITS = { ETH: 4_500_000n * WAD, WSTETH: 5_100_000n * WAD, RETH: 2_800_000n * WAD };

	/** A pool's card, by the pool's name */
	function card(name: string) {
		return [...document.querySelectorAll<HTMLAnchorElement>('a.pool-card')].find(
			(el) => el.querySelector('.pool-name')?.textContent?.trim() === name
		)!;
	}

	function stat(name: string, label: string) {
		const row = [...card(name).querySelectorAll('.stat')].find(
			(el) => el.querySelector('.stat-label')?.textContent?.trim() === label
		);
		return row?.querySelector('.stat-value')?.textContent?.replace(/\s+/g, ' ').trim();
	}

	const action = (name: string) => card(name).querySelector('.card-action')?.textContent?.trim();

	it(
		'shows each pool its own average, deposits and link',
		async () => {
			positions = { RETH: { deposit: 250n * WAD } };
			await mountPage();

			expect(stat('ETH Stability Pool', 'APR (7d avg)')).toBe('3.5 %');
			expect(stat('wstETH Stability Pool', 'APR (7d avg)')).toBe('5.9 %');
			expect(stat('rETH Stability Pool', 'APR (7d avg)')).toBe('7.5 %');
			expect(stat('wstETH Stability Pool', 'TVL')).toBe('$5.1M');
			expect(stat('rETH Stability Pool', 'Your Deposit')).toBe('250.00 BOLD');
			expect(stat('ETH Stability Pool', 'Your Deposit')).toBe('—');
			expect(card('wstETH Stability Pool').getAttribute('href')).toBe('/earn/wsteth');
			expect(action('rETH Stability Pool')).toBe('Manage');
			expect(action('ETH Stability Pool')).toBe('Deposit');
		},
		MOUNT_TEST_TIMEOUT
	);

	// The rate of this moment stood in for it, under the same label
	it(
		'shows — for an average there is none of',
		async () => {
			averages = { ETH: 3.5 };
			await mountPage();
			expect(stat('wstETH Stability Pool', 'APR (7d avg)')).toBe('—');
		},
		MOUNT_TEST_TIMEOUT
	);

	// After a full withdrawal sent without the claim the pool keeps the
	// collateral for its owner, and the card read as for one who never deposited
	it(
		'shows collateral left to claim without a deposit, and leads to it',
		async () => {
			positions = { ETH: { collGain: 5n * 10n ** 16n } };
			await mountPage();

			expect(stat('ETH Stability Pool', 'Your Deposit')).toBe('—');
			expect(stat('ETH Stability Pool', 'To Claim')).toBe('0.0500 WETH');
			expect(action('ETH Stability Pool')).toBe('Manage');
			expect(stat('rETH Stability Pool', 'To Claim')).toBeUndefined();
		},
		MOUNT_TEST_TIMEOUT
	);

	// Each figure waits for its own source: the average for the stats API's,
	// the deposits for the chain's
	it(
		'shows the figure that is there while the other is on its way',
		async () => {
			poolsLoading = true;
			await mountPage();
			expect(stat('ETH Stability Pool', 'APR (7d avg)')).toBe('3.5 %');
			expect(stat('ETH Stability Pool', 'TVL')).toBe('...');
			cleanup?.();

			poolsLoading = false;
			statsLoading = true;
			averages = {};
			await mountPage();
			expect(stat('ETH Stability Pool', 'APR (7d avg)')).toBe('...');
			expect(stat('ETH Stability Pool', 'TVL')).toBe('$4.5M');
		},
		MOUNT_TEST_TIMEOUT
	);
});

describe('earn overview: the sBOLD card', () => {
	let sbold: Record<string, unknown>;

	beforeEach(async () => {
		vi.resetModules();
		const { createReactiveWallet } = await import('../../mocks/reactiveWallet.svelte.js');
		wallet = createReactiveWallet(undefined);
		sbold = {
			hasPosition: false,
			positionUnavailable: false,
			statsLoading: false,
			statsUnavailable: false,
			totalBold: 2_500_000n * 10n ** 18n,
			boldValue: null,
			apr: 6.2
		};
		vi.doMock(
			'#lib/state/index.js',
			() =>
				({
					wallet,
					positions: {
						refresh: vi.fn(),
						getEarnPosition: () => undefined
					},
					liquityStats: {
						loading: false,
						stats: null,
						getSpApy: () => null,
						getSpApy7d: () => null
					},
					pools: { loading: false, getPool: () => undefined },
					sbold
				}) satisfies StateMock
		);
		vi.doMock('#lib/state/deployment/deployment.js', async (importOriginal) => ({
			...(await importOriginal<typeof import('#lib/state/deployment/deployment.js')>()),
			isSboldEnabled: () => true
		}));
	});

	afterEach(() => {
		cleanup?.();
		vi.resetModules();
	});

	function card() {
		return document.querySelector<HTMLAnchorElement>('a.pool-card.sbold')!;
	}

	function statValue(label: string) {
		const stat = [...card().querySelectorAll('.stat')].find(
			(el) => el.querySelector('.stat-label')?.textContent?.trim() === label
		);
		return stat?.querySelector('.stat-value')?.textContent?.replace(/\s+/g, ' ').trim();
	}

	// The card hid an APR of 0 with the missing ones
	it(
		'shows an APR of 0%, and — only when there is no figure',
		async () => {
			sbold.apr = 0;
			await mountPage();
			expect(statValue('APR (1d avg)')).toBe('0.0 %');
			cleanup?.();

			sbold.apr = null;
			await mountPage();
			expect(statValue('APR (1d avg)')).toBe('—');
		},
		MOUNT_TEST_TIMEOUT
	);

	it(
		"shows — and says so when the figures couldn't be loaded",
		async () => {
			Object.assign(sbold, {
				statsUnavailable: true,
				positionUnavailable: true,
				totalBold: null,
				apr: null
			});
			await mountPage();

			expect(statValue('TVL')).toBe('—');
			expect(statValue('APR (1d avg)')).toBe('—');
			expect(card().textContent).toContain("Couldn't load the vault's figures.");
			expect(card().textContent).toContain("Couldn't load your deposit.");
		},
		MOUNT_TEST_TIMEOUT
	);
});

describe('earn overview: the yBOLD card', () => {
	let stats: { branch: Record<string, unknown>; yBOLD: Record<string, unknown> | null } | null;

	beforeEach(async () => {
		vi.resetModules();
		const { createReactiveWallet } = await import('../../mocks/reactiveWallet.svelte.js');
		wallet = createReactiveWallet(undefined);
		stats = null;
		vi.doMock(
			'#lib/state/index.js',
			() =>
				({
					wallet,
					positions: {
						refresh: vi.fn(),
						getEarnPosition: () => undefined
					},
					liquityStats: {
						loading: false,
						get stats() {
							return stats;
						},
						getSpApy: () => null,
						getSpApy7d: () => null
					},
					pools: { loading: false, getPool: () => undefined },
					sbold: {}
				}) satisfies StateMock
		);
		vi.doMock('#lib/state/deployment/deployment.js', async (importOriginal) => ({
			...(await importOriginal<typeof import('#lib/state/deployment/deployment.js')>()),
			isYboldEnabled: () => true
		}));
	});

	afterEach(() => {
		cleanup?.();
		vi.resetModules();
	});

	function card() {
		return document.querySelector<HTMLAnchorElement>('a.pool-card.ybold')!;
	}

	function statValue(label: string) {
		const stat = [...card().querySelectorAll('.stat')].find(
			(el) => el.querySelector('.stat-label')?.textContent?.trim() === label
		);
		return stat?.querySelector('.stat-value')?.textContent?.replace(/\s+/g, '').trim();
	}

	// It showed a description only, and linked the configured page whatever
	// the API said
	it(
		"shows the API's weekly APR and TVL, linked to the API's link",
		async () => {
			stats = {
				branch: {},
				yBOLD: {
					link: 'https://yearn.fi/v3/1/0xfrom-api',
					weeklyApr: 47_538_000_000_000_000n,
					tvl: 6_775_790n * 10n ** 18n
				}
			};
			await mountPage();

			expect(statValue('APR (7d)')).toBe('4.8%');
			expect(statValue('TVL')).toBe('$6.8M');
			expect(card().getAttribute('href')).toBe('https://yearn.fi/v3/1/0xfrom-api');
		},
		MOUNT_TEST_TIMEOUT
	);

	it(
		'shows — without the figures, and the configured page for a link that isn’t https',
		async () => {
			stats = { branch: {}, yBOLD: { link: 'javascript:alert(1)', weeklyApr: null, tvl: null } };
			await mountPage();

			expect(statValue('APR (7d)')).toBe('—');
			expect(statValue('TVL')).toBe('—');
			expect(card().getAttribute('href')).toBe(
				'https://yearn.fi/v3/1/0x9F4330700a36B29952869fac9b33f45EEdd8A3d8'
			);
		},
		MOUNT_TEST_TIMEOUT
	);
});

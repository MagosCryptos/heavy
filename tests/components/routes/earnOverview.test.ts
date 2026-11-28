import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import type { createReactiveWallet } from '../../mocks/reactiveWallet.svelte.js';
import type { StoresMock } from '../../mocks/storesMock.js';

/**
 * The earn overview fetched the user's deposits on mount only: after an
 * account switch it went on showing the previous account's deposits, and
 * after a connect it showed none.
 */

const A = '0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa' as const;
const B = '0xbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb' as const;

let wallet: ReturnType<typeof createReactiveWallet>;
let fetchEarnPositions: ReturnType<typeof vi.fn>;
let watchEarnPositions: ReturnType<typeof vi.fn>;
let stopWatching: ReturnType<typeof vi.fn>;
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
		fetchEarnPositions = vi.fn();
		stopWatching = vi.fn();
		watchEarnPositions = vi.fn(() => stopWatching);
		earnError = null;
		vi.doMock(
			'#lib/stores/index.js',
			() =>
				({
					wallet,
					positions: {
						get earnError() {
							return earnError;
						},
						fetchEarnPositions,
						watchEarnPositions,
						getEarnPosition: () => undefined
					},
					liquityStats: {
						loading: false,
						stats: null,
						fetchStats: vi.fn(),
						getSpApy: () => null,
						getSpApy7d: () => null
					},
					pools: { loading: false, fetchPoolStats: vi.fn(), getPool: () => undefined },
					sbold: {}
				}) satisfies StoresMock
		);
	});

	afterEach(() => {
		cleanup?.();
		vi.resetModules();
	});

	it(
		'fetches the new account deposits on a switch and on a connect',
		async () => {
			const flushSync = await mountPage();
			expect(fetchEarnPositions).toHaveBeenCalledTimes(1);

			wallet.address = B;
			flushSync();
			expect(fetchEarnPositions).toHaveBeenCalledTimes(2);

			wallet.address = undefined;
			flushSync();
			expect(fetchEarnPositions).toHaveBeenCalledTimes(2);

			wallet.address = A;
			flushSync();
			expect(fetchEarnPositions).toHaveBeenCalledTimes(3);
		},
		MOUNT_TEST_TIMEOUT
	);

	// A liquidation against a pool, someone else's transaction, stayed off the
	// list until the page was left (how often is the positions store's,
	// positions-store.test.ts)
	it(
		'reads the deposits again while it is open, and stops when it is left',
		async () => {
			await mountPage();
			expect(watchEarnPositions).toHaveBeenCalledTimes(1);
			expect(stopWatching).not.toHaveBeenCalled();

			cleanup?.();
			expect(stopWatching).toHaveBeenCalledTimes(1);
		},
		MOUNT_TEST_TIMEOUT
	);

	// A deposit that couldn't be read looked like no deposit: "—" and "Deposit"
	it(
		'says the deposits couldn’t be loaded, and reads them again on Retry',
		async () => {
			earnError = new Error('rpc down');
			await mountPage();
			expect(document.body.textContent).toContain('Couldn’t load your stability pool deposits');

			const reads = fetchEarnPositions.mock.calls.length;
			[...document.querySelectorAll('button')]
				.find((b) => b.textContent?.trim() === 'Retry')!
				.click();

			expect(fetchEarnPositions.mock.calls.length).toBe(reads + 1);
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

describe('earn overview: the sBOLD card', () => {
	let sbold: Record<string, unknown>;

	beforeEach(async () => {
		vi.resetModules();
		const { createReactiveWallet } = await import('../../mocks/reactiveWallet.svelte.js');
		wallet = createReactiveWallet(undefined);
		sbold = {
			fetchStats: vi.fn(),
			fetchPosition: vi.fn(),
			hasPosition: false,
			positionUnavailable: false,
			statsLoading: false,
			statsUnavailable: false,
			totalBold: 2_500_000n * 10n ** 18n,
			boldValue: null,
			apr: 6.2
		};
		vi.doMock(
			'#lib/stores/index.js',
			() =>
				({
					wallet,
					positions: {
						fetchEarnPositions: vi.fn(),
						watchEarnPositions: () => () => {},
						getEarnPosition: () => undefined
					},
					liquityStats: {
						loading: false,
						stats: null,
						fetchStats: vi.fn(),
						getSpApy: () => null,
						getSpApy7d: () => null
					},
					pools: { loading: false, fetchPoolStats: vi.fn(), getPool: () => undefined },
					sbold
				}) satisfies StoresMock
		);
		vi.doMock('#lib/models/facts/deployment.js', async (importOriginal) => ({
			...(await importOriginal<typeof import('#lib/models/facts/deployment.js')>()),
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

	// They loaded only with a wallet connected, and the TVL showed $0 until then
	it(
		"loads the vault's figures without a wallet, and the deposit with one",
		async () => {
			const flushSync = await mountPage();
			expect(sbold.fetchStats).toHaveBeenCalledTimes(1);
			expect(sbold.fetchPosition).not.toHaveBeenCalled();
			expect(statValue('TVL')).toBe('$2.5M');

			wallet.address = A;
			flushSync();
			expect(sbold.fetchPosition).toHaveBeenCalledTimes(1);
		},
		MOUNT_TEST_TIMEOUT
	);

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
			'#lib/stores/index.js',
			() =>
				({
					wallet,
					positions: {
						fetchEarnPositions: vi.fn(),
						watchEarnPositions: () => () => {},
						getEarnPosition: () => undefined
					},
					liquityStats: {
						loading: false,
						get stats() {
							return stats;
						},
						fetchStats: vi.fn(),
						getSpApy: () => null,
						getSpApy7d: () => null
					},
					pools: { loading: false, fetchPoolStats: vi.fn(), getPool: () => undefined },
					sbold: {}
				}) satisfies StoresMock
		);
		vi.doMock('#lib/models/facts/deployment.js', async (importOriginal) => ({
			...(await importOriginal<typeof import('#lib/models/facts/deployment.js')>()),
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

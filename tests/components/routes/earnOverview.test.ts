import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import type { createReactiveWallet } from '../../mocks/reactiveWallet.svelte.js';

/**
 * The earn overview fetched the user's deposits on mount only: after an
 * account switch it went on showing the previous account's deposits, and
 * after a connect it showed none.
 */

const A = '0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa' as const;
const B = '0xbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb' as const;

let wallet: ReturnType<typeof createReactiveWallet>;
let fetchEarnPositions: ReturnType<typeof vi.fn>;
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
		vi.doMock('#lib/stores/index.js', () => ({
			wallet,
			positions: { fetchEarnPositions, getEarnPosition: () => undefined },
			liquityStats: {
				loading: false,
				stats: null,
				fetchStats: vi.fn(),
				getSpApy: () => null,
				getSpApy7d: () => null
			},
			pools: { loading: false, fetchPoolStats: vi.fn(), getPool: () => undefined },
			sbold: { isEnabled: false }
		}));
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
		vi.doMock('#lib/stores/index.js', () => ({
			wallet,
			positions: { fetchEarnPositions: vi.fn(), getEarnPosition: () => undefined },
			liquityStats: {
				loading: false,
				stats: null,
				fetchStats: vi.fn(),
				getSpApy: () => null,
				getSpApy7d: () => null
			},
			pools: { loading: false, fetchPoolStats: vi.fn(), getPool: () => undefined },
			sbold
		}));
		vi.doMock('#lib/sbold/index.js', async (importOriginal) => ({
			...(await importOriginal<typeof import('#lib/sbold/index.js')>()),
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
			expect(statValue('APR (weighted avg)')).toBe('—');
			expect(card().textContent).toContain("Couldn't load the vault's figures.");
			expect(card().textContent).toContain("Couldn't load your deposit.");
		},
		MOUNT_TEST_TIMEOUT
	);
});

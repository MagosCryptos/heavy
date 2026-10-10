import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import type { FormattedTrove } from '#lib/graphql/index.js';

/**
 * Which loan /loan shows. The account's troves come sorted by last update,
 * closed ones included, so the first entry is often a loan that was just
 * closed.
 */

const WAD = 10n ** 18n;

function makeTrove(overrides: Partial<FormattedTrove>): FormattedTrove {
	return {
		id: '0:1',
		troveId: '1',
		collateralIndex: 0,
		collateralSymbol: 'ETH',
		status: 'active',
		deposit: 10n * WAD,
		debt: 10_000n * WAD,
		interestRate: 55_000000000000000n,
		interestRatePercent: 5.5,
		collateralRatio: null,
		isInBatch: false,
		batchManager: null,
		createdAt: new Date(0),
		updatedAt: new Date(0),
		mightBeLeveraged: false,
		isZombie: false,
		lastInterestRateAdjTime: 0n,
		...overrides
	};
}

// Most recently updated first, as the subgraph query sorts them
const closedEth = makeTrove({ id: '0:1', troveId: '1', status: 'closed', deposit: 0n, debt: 0n });
const openReth = makeTrove({
	id: '2:2',
	troveId: '2',
	collateralIndex: 2,
	collateralSymbol: 'RETH',
	deposit: 7n * WAD
});

// A redemption took its debt under the minimum
const zombieWsteth = makeTrove({
	id: '1:3',
	troveId: '3',
	collateralIndex: 1,
	collateralSymbol: 'WSTETH',
	debt: 1500n * WAD,
	isZombie: true
});

let cleanup: (() => void) | null = null;

// Mounting a route layout pulls the whole component tree.
const MOUNT_TEST_TIMEOUT = 30_000;

async function mountLayout(search: string) {
	vi.doMock('$app/state', () => ({
		page: { url: new URL(`http://localhost/loan/colldebt/${search}`), params: {} }
	}));

	// From the same module instance as the layout, after resetModules
	const { mount, unmount, flushSync, createRawSnippet } = await import('svelte');
	const Layout = (await import('../../../src/routes/loan/+layout.svelte')).default;
	const children = createRawSnippet(() => ({ render: () => '<div class="tab-body">tab</div>' }));

	const target = document.createElement('div');
	document.body.appendChild(target);
	const component = mount(Layout, { target, props: { children } });
	flushSync();

	cleanup = () => {
		unmount(component);
		target.remove();
		cleanup = null;
	};
	return target;
}

describe('/loan: which loan it shows', () => {
	beforeEach(() => {
		vi.resetModules();

		const all = [closedEth, openReth, zombieWsteth];
		vi.doMock('#lib/stores/index.js', () => ({
			wallet: {
				address: '0x1111111111111111111111111111111111111111',
				isConnected: true,
				onContextChange: () => () => {}
			},
			troves: {
				troves: all,
				activeTroves: [openReth],
				loading: false,
				fetchTroves: vi.fn(),
				getTrove: (coll: number, id: string) =>
					all.find((t) => t.collateralIndex === coll && t.troveId === id)
			},
			prices: { getPrice: () => 3000 },
			shutdown: { isBranchShutdown: () => false },
			protocolStats: { lastUpdated: new Date(), fetchStats: vi.fn(), getDebtInFront: () => null }
		}));
	});

	afterEach(() => {
		cleanup?.();
		vi.resetModules();
	});

	// A failed subgraph query rendered as "No loan found for this account"
	it(
		'says the loans couldn’t be loaded, with a retry, when the query fails',
		async () => {
			const fetchTroves = vi.fn();
			vi.doMock('#lib/stores/index.js', () => ({
				wallet: {
					address: '0x1111111111111111111111111111111111111111',
					isConnected: true,
					onContextChange: () => () => {}
				},
				troves: {
					troves: [],
					activeTroves: [],
					loading: false,
					error: new Error('subgraph unavailable'),
					fetchTroves,
					getTrove: () => undefined
				},
				prices: { getPrice: () => 3000 },
				shutdown: { isBranchShutdown: () => false },
				protocolStats: { lastUpdated: new Date(), fetchStats: vi.fn(), getDebtInFront: () => null }
			}));
			const target = await mountLayout('');

			expect(target.textContent).toContain("Your loans couldn't be loaded.");
			expect(target.textContent).not.toContain('No loan found');

			fetchTroves.mockClear();
			[...target.querySelectorAll('button')]
				.find((b) => b.textContent?.trim() === 'Retry')!
				.click();
			expect(fetchTroves).toHaveBeenCalledWith('0x1111111111111111111111111111111111111111');
		},
		MOUNT_TEST_TIMEOUT
	);

	it(
		'shows the open loan when the link names none, not the closed one listed first',
		async () => {
			const target = await mountLayout('');

			expect(target.textContent).toContain('RETH');
			expect(target.querySelector('.tab-body')).not.toBeNull();
		},
		MOUNT_TEST_TIMEOUT
	);

	// It said "add collateral, borrow, repay", and adding collateral or
	// repaying reverts until the debt is back to the minimum
	it(
		'tells a zombie loan to borrow back to the minimum, or close',
		async () => {
			const target = await mountLayout('?coll=1&trove=3');

			expect(target.textContent).toContain(
				'Borrow enough to bring the debt back to at least 2,000 BOLD, or close the loan.'
			);
			expect(target.textContent).not.toContain('add collateral, borrow, repay');
		},
		MOUNT_TEST_TIMEOUT
	);

	it(
		'says a closed loan is closed instead of offering to adjust it',
		async () => {
			const target = await mountLayout('?coll=0&trove=1');

			expect(target.textContent).toContain('This loan is closed.');
			expect(target.querySelector('.tab-body')).toBeNull();
		},
		MOUNT_TEST_TIMEOUT
	);

	it(
		'shows the loan a link names',
		async () => {
			const target = await mountLayout('?coll=2&trove=2');

			expect(target.textContent).toContain('RETH');
			expect(target.querySelector('.tab-body')).not.toBeNull();
		},
		MOUNT_TEST_TIMEOUT
	);
});

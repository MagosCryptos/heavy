import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { standInFlowContext } from '../../mocks/flowContext.js';
import type { Loan } from '#lib/types/index.js';
import type { StateMock } from '../../mocks/stateMock.js';
import { landFlow } from '../../mocks/flowLanded.js';

/**
 * Which loan /loan shows. The account's troves come sorted by last update,
 * liquidated ones included, and one just closed until the list is read again,
 * so the first entry can be a loan that is gone.
 */

const WAD = 10n ** 18n;

function makeTrove(overrides: Partial<Loan>): Loan {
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
		isInBatch: false,
		batchManager: null,
		createdAt: new Date(0),
		updatedAt: new Date(0),
		mightBeLeveraged: false,
		isZombie: false,
		lastInterestRateAdjTime: 0n,
		figures: 'live',
		redemptions: null,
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

const liquidatedWsteth = makeTrove({
	id: '1:4',
	troveId: '4',
	collateralIndex: 1,
	collateralSymbol: 'WSTETH',
	status: 'liquidated',
	deposit: 0n,
	debt: 0n
});

// The last on-chain refresh failed for it, and one that has not landed yet
const failedEth = makeTrove({ id: '0:8', troveId: '8', figures: 'failed' });
const indexedEth = makeTrove({ id: '0:9', troveId: '9', figures: 'indexed' });

// Opened through the leverage zapper, with the subgraph flag set
const flaggedEth = makeTrove({ id: '0:5', troveId: '5', mightBeLeveraged: true });

// Redeemed three times since its owner last changed it, at midday UTC so
// the date reads the same in any time zone
const REDEEMED_SINCE = new Date(Date.UTC(2026, 9, 5, 12));
const redeemedReth = makeTrove({
	id: '2:6',
	troveId: '6',
	collateralIndex: 2,
	collateralSymbol: 'RETH',
	status: 'redeemed',
	redemptions: {
		count: 3,
		since: REDEEMED_SINCE,
		debt: 12345n * (WAD / 10n),
		coll: 4n * (WAD / 10n)
	}
});
const fullyRedeemedEth = makeTrove({
	id: '0:7',
	troveId: '7',
	status: 'redeemed',
	debt: 0n,
	isZombie: true,
	redemptions: { count: 1, since: REDEEMED_SINCE, debt: 2000n * WAD, coll: WAD / 2n }
});

const ACCOUNT = '0x1111111111111111111111111111111111111111';

let priceIsStale = false;
let cleanup: (() => void) | null = null;
let readSurplus: ReturnType<typeof vi.fn>;
let readLeverable: ReturnType<typeof vi.fn>;
let startFlow: ReturnType<typeof vi.fn>;
let refreshLive: ReturnType<typeof vi.fn>;

// Mounting a route layout pulls the whole component tree.
const MOUNT_TEST_TIMEOUT = 30_000;

async function mountLayout(search: string) {
	vi.doMock('$app/state', () => ({
		page: { url: new URL(`http://localhost/loan/colldebt/${search}`), params: {} }
	}));

	// From the same module instance as the layout, after resetModules
	const { mount, unmount, flushSync, createRawSnippet } = await import('svelte');
	const Layout = (await import('../../../src/routes/loan/+layout.svelte')).default;
	const FlowContextHost = (await import('../../mocks/FlowContextHost.svelte')).default;
	const children = createRawSnippet(() => ({ render: () => '<div class="tab-body">tab</div>' }));

	const target = document.createElement('div');
	document.body.appendChild(target);
	const component = mount(FlowContextHost, {
		target,
		props: { Inner: Layout, props: { children }, flowContext: standInFlowContext(startFlow) }
	});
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

		const all = [
			closedEth,
			openReth,
			zombieWsteth,
			liquidatedWsteth,
			flaggedEth,
			redeemedReth,
			fullyRedeemedEth,
			failedEth,
			indexedEth
		];
		refreshLive = vi.fn();
		vi.doMock(
			'#lib/state/index.js',
			() =>
				({
					wallet: {
						address: '0x1111111111111111111111111111111111111111',
						isConnected: true,
						onContextChange: () => () => {}
					},
					troves: {
						troves: all,
						activeTroves: [openReth],
						reading: false,
						// What the chain says of a loan by its id: asked of the closed one
						addTrove: vi.fn().mockResolvedValue({ kind: 'closed' }),
						refresh: vi.fn(),
						refreshLive
					},
					prices: { getPrice: () => 3000, isStale: () => priceIsStale },
					shutdown: { isBranchShutdown: () => false },
					protocolStats: {
						refresh: vi.fn(),
						getDebtInFront: () => null
					}
				}) satisfies StateMock
		);

		readSurplus = vi.fn().mockResolvedValue(0n);
		readLeverable = vi.fn().mockResolvedValue(false);
		startFlow = vi.fn().mockResolvedValue(true);
		vi.doMock('#lib/internals/troves/collSurplus.js', () => ({
			readCollateralSurplus: readSurplus
		}));
		vi.doMock('#lib/internals/troves/zapper.js', async (importOriginal) => ({
			...(await importOriginal<typeof import('#lib/internals/troves/zapper.js')>()),
			isLeverageZapperReceiver: readLeverable
		}));
	});

	afterEach(() => {
		cleanup?.();
		vi.resetModules();
		priceIsStale = false;
	});

	// A failed subgraph query rendered as "No loan found for this account"
	it(
		'says the loans couldn’t be loaded, with a retry, when the query fails',
		async () => {
			const refresh = vi.fn();
			vi.doMock(
				'#lib/state/index.js',
				() =>
					({
						wallet: {
							address: '0x1111111111111111111111111111111111111111',
							isConnected: true,
							onContextChange: () => () => {}
						},
						troves: {
							troves: [],
							activeTroves: [],
							reading: false,
							error: new Error('subgraph unavailable'),
							refresh
						},
						prices: { getPrice: () => 3000, isStale: () => priceIsStale },
						shutdown: { isBranchShutdown: () => false },
						protocolStats: {
							refresh: vi.fn(),
							getDebtInFront: () => null
						}
					}) satisfies StateMock
			);
			const target = await mountLayout('');

			expect(target.textContent).toContain("Your loans couldn't be loaded.");
			expect(target.textContent).not.toContain('No loan found');

			refresh.mockClear();
			[...target.querySelectorAll('button')]
				.find((b) => b.textContent?.trim() === 'Retry')!
				.click();
			expect(refresh).toHaveBeenCalledTimes(1);
		},
		MOUNT_TEST_TIMEOUT
	);

	// The alert turned into "Loading your loan…" and back with every try
	it(
		'keeps saying so while the query is tried again, and that it is',
		async () => {
			vi.doMock(
				'#lib/state/index.js',
				() =>
					({
						wallet: {
							address: '0x1111111111111111111111111111111111111111',
							isConnected: true,
							onContextChange: () => () => {}
						},
						troves: {
							troves: [],
							activeTroves: [],
							reading: true,
							error: new Error('subgraph unavailable'),
							refresh: vi.fn()
						},
						prices: { getPrice: () => 3000, isStale: () => priceIsStale },
						shutdown: { isBranchShutdown: () => false },
						protocolStats: {
							refresh: vi.fn(),
							getDebtInFront: () => null
						}
					}) satisfies StateMock
			);
			const target = await mountLayout('');

			expect(target.textContent).toContain("Your loans couldn't be loaded.");
			expect(target.textContent).not.toContain('Loading your loan');
			const retrying = [...target.querySelectorAll('button')].find(
				(b) => b.textContent?.trim() === 'Retrying…'
			);
			expect(retrying?.disabled).toBe(true);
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

	// Upstream says how often a loan was redeemed since its owner last
	// changed it; Heavy said nothing short of a zombie
	it(
		'says how many redemptions a loan has had since its owner last changed it',
		async () => {
			const target = await mountLayout('?coll=2&trove=6');
			const notice = target.querySelector('.redemption-alert')!;
			const text = notice.textContent!.replace(/\s+/g, ' ');

			expect(text).toContain('Loan partially redeemed');
			expect(text).toContain(
				'3 redemptions since your last change to this loan, on Oct 5, 2026: 1,234.50 BOLD repaid in exchange for 0.4000 RETH.'
			);
			expect(notice.querySelector('time')?.getAttribute('datetime')).toBe(
				REDEEMED_SINCE.toISOString()
			);
		},
		MOUNT_TEST_TIMEOUT
	);

	it(
		'calls a loan with no debt left fully redeemed, next to the zombie notice',
		async () => {
			const target = await mountLayout('?coll=0&trove=7');
			const text = target.querySelector('.redemption-alert')!.textContent!.replace(/\s+/g, ' ');

			expect(text).toContain('Loan fully redeemed');
			expect(text).toContain('1 redemption since your last change');
			expect(target.querySelector('.zombie-alert')).not.toBeNull();
		},
		MOUNT_TEST_TIMEOUT
	);

	// Upstream's loan card menu. /loan shows only the connected account's
	// loans, so the link anyone can open is the owner's account page
	it(
		'links the owner and the trove NFT on the explorer, and copies a public link',
		async () => {
			const written: string[] = [];
			Object.defineProperty(navigator, 'clipboard', {
				configurable: true,
				value: { writeText: async (value: string) => void written.push(value) }
			});
			const { BRANCHES } = await import('#lib/internals/web3/env.js');
			const target = await mountLayout('?coll=2&trove=6');
			const links = [...target.querySelectorAll<HTMLAnchorElement>('.loan-links a')];

			expect(links.map((a) => [a.textContent?.trim(), a.href, a.target, a.rel])).toEqual([
				[
					'Owner 0x1111…1111 ↗',
					`https://etherscan.io/address/${ACCOUNT}`,
					'_blank',
					'noopener noreferrer'
				],
				[
					'NFT ↗',
					`https://etherscan.io/nft/${BRANCHES[2]!.contracts.TROVE_NFT}/6`,
					'_blank',
					'noopener noreferrer'
				]
			]);

			const copy = target.querySelector<HTMLButtonElement>('.loan-links button')!;
			expect(copy.textContent?.trim()).toBe('Copy public link');
			copy.click();
			await vi.waitFor(() => expect(written).toHaveLength(1));
			expect(written[0]).toBe(`${window.location.origin}/account/?address=${ACCOUNT}`);
			const { flushSync } = await import('svelte');
			await vi.waitFor(() => {
				flushSync();
				expect(copy.textContent?.trim()).toBe('Copied');
			});
		},
		MOUNT_TEST_TIMEOUT
	);

	it(
		'marks the liquidation price when the price is the last one recorded',
		async () => {
			const liquidationPrice = (target: HTMLElement) =>
				[...target.querySelectorAll('.stat')]
					.find(
						(el) => el.querySelector('.stat-label')?.textContent?.trim() === 'Liquidation Price'
					)
					?.textContent?.replace(/\s+/g, ' ');

			expect(liquidationPrice(await mountLayout('?coll=2&trove=2'))).not.toContain('last recorded');
			cleanup?.();

			priceIsStale = true;
			expect(liquidationPrice(await mountLayout('?coll=2&trove=2'))).toContain('last recorded');
		},
		MOUNT_TEST_TIMEOUT
	);

	// A failed refresh left the loan on figures that may be a repayment or a
	// redemption old, with nothing to say so
	it(
		'warns when the last on-chain refresh failed, and retries it',
		async () => {
			const target = await mountLayout('?coll=0&trove=8');

			const alert = target.querySelector('.figures-alert');
			expect(alert?.textContent).toContain('Couldn’t refresh this loan’s on-chain figures');
			[...alert!.querySelectorAll('button')]
				.find((b) => b.textContent?.trim() === 'Retry')!
				.click();

			expect(refreshLive).toHaveBeenCalledTimes(1);
		},
		MOUNT_TEST_TIMEOUT
	);

	it(
		'does not warn when the figures are live, or still loading',
		async () => {
			expect((await mountLayout('?coll=2&trove=2')).querySelector('.figures-alert')).toBeNull();
			cleanup?.();

			expect((await mountLayout('?coll=0&trove=9')).querySelector('.figures-alert')).toBeNull();
		},
		MOUNT_TEST_TIMEOUT
	);

	it(
		'says nothing of redemptions on a loan without any',
		async () => {
			const target = await mountLayout('?coll=1&trove=3');

			expect(target.querySelector('.redemption-alert')).toBeNull();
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
	// The surplus could only be claimed from /account; the loan page said
	// "This loan was liquidated." and nothing else
	it(
		"offers to claim what's left of a liquidated loan's collateral",
		async () => {
			readSurplus.mockResolvedValue(WAD / 2n);
			const target = await mountLayout('?coll=1&trove=4');

			const claim = await vi.waitFor(() => {
				const button = [...target.querySelectorAll('button')].find(
					(b) => b.textContent?.trim() === 'Claim remaining collateral'
				);
				if (!button) throw new Error('no claim button yet');
				return button;
			});
			expect(readSurplus).toHaveBeenCalledWith(1, ACCOUNT);
			const surplus = target.querySelector('.surplus')!.textContent!.replace(/\s+/g, ' ');
			expect(surplus).toContain('0.5');
			expect(surplus).toContain('WSTETH');

			claim.click();
			await vi.waitFor(() => expect(startFlow).toHaveBeenCalledTimes(1));
			expect(startFlow.mock.calls[0]![0]).toEqual({
				recipeId: 'claimCollateralSurplus',
				account: ACCOUNT,
				branchId: 1
			});

			// Once the claim is confirmed, the surplus is read again
			const reads = readSurplus.mock.calls.length;
			await landFlow(startFlow.mock.calls[0]);
			await vi.waitFor(() => expect(readSurplus.mock.calls.length).toBe(reads + 1));
		},
		MOUNT_TEST_TIMEOUT
	);

	// startFlow builds the steps before the modal opens, so a failure there has
	// no transaction UI to show it; and until it returns a second click would
	// start a second flow
	describe('starting the surplus claim', () => {
		async function mountClaimable() {
			readSurplus.mockResolvedValue(WAD / 2n);
			const target = await mountLayout('?coll=1&trove=4');
			await vi.waitFor(() => expect(claimButton(target)).toBeDefined());
			return target;
		}
		const claimButton = (target: HTMLElement) =>
			[...target.querySelectorAll('button')].find(
				(b) => b.textContent?.trim() === 'Claim remaining collateral'
			);

		it(
			'says why the claim could not be prepared, and claims again',
			async () => {
				const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
				startFlow.mockRejectedValueOnce(new Error('registry read failed'));
				const target = await mountClaimable();

				claimButton(target)!.click();
				await vi.waitFor(() =>
					expect(target.textContent).toContain(
						'Could not prepare the transaction: registry read failed'
					)
				);
				expect(claimButton(target)!.disabled).toBe(false);

				claimButton(target)!.click();
				await vi.waitFor(() => expect(startFlow).toHaveBeenCalledTimes(2));
				await vi.waitFor(() => expect(target.textContent).not.toContain('Could not prepare'));
				logged.mockRestore();
			},
			MOUNT_TEST_TIMEOUT
		);

		it(
			'disables the claim while the flow starts',
			async () => {
				let release!: (started: boolean) => void;
				startFlow.mockReturnValueOnce(new Promise<boolean>((resolve) => (release = resolve)));
				const target = await mountClaimable();

				claimButton(target)!.click();
				await vi.waitFor(() => expect(claimButton(target)!.disabled).toBe(true));

				release(true);
				await vi.waitFor(() => expect(claimButton(target)!.disabled).toBe(false));
			},
			MOUNT_TEST_TIMEOUT
		);
	});

	it(
		'offers no claim when the liquidation left nothing over',
		async () => {
			const target = await mountLayout('?coll=1&trove=4');

			await vi.waitFor(() => expect(readSurplus).toHaveBeenCalledWith(1, ACCOUNT));
			await new Promise((resolve) => setTimeout(resolve, 0));
			expect(target.textContent).toContain('This loan was liquidated.');
			expect(target.textContent).not.toContain('Claim remaining collateral');
			expect(target.textContent).not.toContain("Couldn't check");
		},
		MOUNT_TEST_TIMEOUT
	);

	it(
		"says when it couldn't check for a surplus, and retries",
		async () => {
			readSurplus.mockRejectedValueOnce(new Error('fetch failed'));
			const target = await mountLayout('?coll=1&trove=4');

			await vi.waitFor(() =>
				expect(target.textContent).toContain(
					"Couldn't check for collateral left over from the liquidation."
				)
			);
			readSurplus.mockResolvedValue(WAD);
			[...target.querySelectorAll('button')]
				.find((b) => b.textContent?.trim() === 'Retry')!
				.click();
			await vi.waitFor(() => expect(target.textContent).toContain('Claim remaining collateral'));
		},
		MOUNT_TEST_TIMEOUT
	);

	it(
		'reads no surplus for a loan that was closed, not liquidated',
		async () => {
			await mountLayout('?coll=0&trove=1');
			await new Promise((resolve) => setTimeout(resolve, 0));

			expect(readSurplus).not.toHaveBeenCalled();
		},
		MOUNT_TEST_TIMEOUT
	);
	describe('the Leverage tab', () => {
		const tabNames = (target: HTMLElement) =>
			[...target.querySelectorAll('[role="tab"]')].map((tab) => tab.textContent?.trim());

		// It needed the subgraph's mightBeLeveraged flag, which 23 of 40 recent
		// zapper-opened loans lacked
		it(
			'shows for an unflagged loan whose receiver is the leverage zapper',
			async () => {
				readLeverable.mockResolvedValue(true);
				const target = await mountLayout('?coll=2&trove=2');

				await vi.waitFor(() => expect(tabNames(target)).toContain('Leverage'));
				expect(readLeverable).toHaveBeenCalledWith(2, 2n);
			},
			MOUNT_TEST_TIMEOUT
		);

		it(
			'hides for a loan the zapper is not the receiver of, even a flagged one',
			async () => {
				const target = await mountLayout('?coll=0&trove=5');
				// The flag stands in until the read lands
				expect(tabNames(target)).toContain('Leverage');

				await vi.waitFor(() => expect(tabNames(target)).not.toContain('Leverage'));
				expect(tabNames(target)).toEqual(['Update Loan', 'Interest Rate', 'Close Loan']);
			},
			MOUNT_TEST_TIMEOUT
		);

		it(
			'falls back to the flag when the read fails',
			async () => {
				readLeverable.mockRejectedValue(new Error('fetch failed'));
				const target = await mountLayout('?coll=0&trove=5');
				await vi.waitFor(() => expect(readLeverable).toHaveBeenCalled());
				await new Promise((resolve) => setTimeout(resolve, 0));

				expect(tabNames(target)).toContain('Leverage');
			},
			MOUNT_TEST_TIMEOUT
		);

		it(
			'hides for an unflagged loan when the read fails',
			async () => {
				readLeverable.mockRejectedValue(new Error('fetch failed'));
				const target = await mountLayout('?coll=2&trove=2');
				await vi.waitFor(() => expect(readLeverable).toHaveBeenCalled());
				await new Promise((resolve) => setTimeout(resolve, 0));

				expect(tabNames(target)).not.toContain('Leverage');
			},
			MOUNT_TEST_TIMEOUT
		);

		it(
			'hides for a zombie loan the zapper could lever',
			async () => {
				readLeverable.mockResolvedValue(true);
				const target = await mountLayout('?coll=1&trove=3');
				await vi.waitFor(() => expect(readLeverable).toHaveBeenCalled());
				await new Promise((resolve) => setTimeout(resolve, 0));

				expect(tabNames(target)).not.toContain('Leverage');
			},
			MOUNT_TEST_TIMEOUT
		);
	});
	describe('borrow and multiply views', () => {
		const label = (target: HTMLElement) =>
			target.querySelector('.collateral-label')?.textContent?.trim();
		const toggle = (target: HTMLElement, text: string) =>
			[...target.querySelectorAll('button')].find((b) => b.textContent?.trim() === text);

		beforeEach(() => localStorage.clear());

		// 10 ETH against 10,000 BOLD at $3,000: 1.5x, 6.6667 ETH of equity
		it(
			'shows a loan the subgraph flags as leveraged as a multiply position',
			async () => {
				const target = await mountLayout('?coll=0&trove=5');
				const header = target.querySelector('.collateral-details')!.textContent!;

				expect(label(target)).toBe('Multiply · Net value');
				expect(header.replace(/\s+/g, ' ')).toContain('6.6667');
				expect(target.querySelector('.leverage-factor')?.textContent).toBe('1.5x');
				expect(target.textContent).toContain('Exposure');
				expect(toggle(target, 'Show as BOLD loan')).toBeDefined();
			},
			MOUNT_TEST_TIMEOUT
		);

		it(
			'switches view, and remembers the choice for this loan',
			async () => {
				const target = await mountLayout('?coll=2&trove=2');
				expect(label(target)).toBe('BOLD loan · Collateral');
				expect(target.textContent).not.toContain('Exposure');

				toggle(target, 'Show as Multiply position')!.click();
				const { flushSync } = await import('svelte');
				flushSync();
				expect(label(target)).toBe('Multiply · Net value');
				cleanup?.();

				const remounted = await mountLayout('?coll=2&trove=2');
				expect(label(remounted)).toBe('Multiply · Net value');
				expect(toggle(remounted, 'Show as BOLD loan')).toBeDefined();
			},
			MOUNT_TEST_TIMEOUT
		);

		it(
			'keeps working when the browser refuses storage',
			async () => {
				const setItem = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
					throw new DOMException('denied', 'SecurityError');
				});
				const getItem = vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
					throw new DOMException('denied', 'SecurityError');
				});
				try {
					const target = await mountLayout('?coll=2&trove=2');
					toggle(target, 'Show as Multiply position')!.click();
					const { flushSync } = await import('svelte');
					flushSync();
					expect(label(target)).toBe('Multiply · Net value');
				} finally {
					setItem.mockRestore();
					getItem.mockRestore();
				}
			},
			MOUNT_TEST_TIMEOUT
		);
	});
});

describe('/loan: loans listed from the chain', () => {
	let addTrove: ReturnType<typeof vi.fn>;

	beforeEach(() => {
		vi.resetModules();
		addTrove = vi.fn().mockResolvedValue({ kind: 'notFound' });
		vi.doMock(
			'#lib/state/index.js',
			() =>
				({
					wallet: { address: ACCOUNT, isConnected: true, onContextChange: () => () => {} },
					troves: {
						troves: [],
						activeTroves: [],
						reading: false,
						error: null,
						source: 'chain',
						unlistedCount: 1,
						refresh: vi.fn(),
						addTrove
					},
					prices: { getPrice: () => 3000, isStale: () => priceIsStale },
					shutdown: { isBranchShutdown: () => false },
					protocolStats: {
						refresh: vi.fn(),
						getDebtInFront: () => null
					}
				}) satisfies StateMock
		);
	});

	afterEach(() => {
		cleanup?.();
		vi.resetModules();
		priceIsStale = false;
	});

	// The chain's listing misses some troves; a link to one said "No loan found"
	it(
		'looks up the loan a link names that the listing missed, once',
		async () => {
			const target = await mountLayout('?coll=2&trove=0x123');

			expect(addTrove).toHaveBeenCalledTimes(1);
			expect(addTrove).toHaveBeenCalledWith('0x123');
			await vi.waitFor(() =>
				expect(target.textContent).toContain(
					"This loan isn't among the ones found on the chain for this account."
				)
			);
			expect(target.textContent).not.toContain('No loan found');
			expect(target.querySelector('form input')).not.toBeNull();
			expect(addTrove).toHaveBeenCalledTimes(1);
		},
		MOUNT_TEST_TIMEOUT
	);

	it(
		'offers the loan-id field without looking anything up when the link names no loan',
		async () => {
			const target = await mountLayout('');

			expect(addTrove).not.toHaveBeenCalled();
			expect(target.textContent).toContain('No loan was found on the chain for this account.');
			expect(target.textContent).toContain("One of them couldn't be listed.");
		},
		MOUNT_TEST_TIMEOUT
	);
});

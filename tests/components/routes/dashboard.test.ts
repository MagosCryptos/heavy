import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import type { EarnPosition, LiquityStats, Loan } from '#lib/types/index.js';
import type { ProtocolStats } from '#lib/internals/graphql/queries/stats.js';
import type { StoresMock } from '../../mocks/storesMock.js';

/**
 * The dashboard's loan cards rate risk on the same MCR-relative scale as
 * the loan pages. They had a collateral-ratio scale of their own (200% /
 * 150%), read from a ratio that was null without a price, so a card with
 * no price showed "LTV 0.0%" and a medium-risk dot.
 */

const ACCOUNT = '0x1111111111111111111111111111111111111111' as const;
const WAD = 10n ** 18n;

// 5 wstETH against 8,500 BOLD
const trove: Loan = {
	id: '1:42',
	troveId: '42',
	collateralIndex: 1,
	collateralSymbol: 'WSTETH',
	status: 'active',
	deposit: 5n * WAD,
	debt: 8500n * WAD,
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
	redemptions: null
};

let price: number | undefined;
let stale: string[] = [];
let trovesError: Error | null = null;
let activeTroves: Loan[] = [];
let stats: Partial<LiquityStats> | null = null;
// What the chain said of each branch's debt, ETH first; null for a branch not read
let branchDebts: (bigint | null)[] | null = null;
let figuresLoading = false;
let bracketsLoading = false;
let trovesSource: 'subgraph' | 'chain' = 'subgraph';
let unlistedCount = 0;
let unindexedCount = 0;
let sboldOn = false;
let yboldOn = false;
let sbold: Record<string, unknown> = {};
let airdropOn = false;
let fetchAirdropVaults: ReturnType<typeof vi.fn>;
let stopWatching: ReturnType<typeof vi.fn<() => void>>;
let watchLiveData: ReturnType<typeof vi.fn<() => () => void>>;
let stopWatchingDeposits: ReturnType<typeof vi.fn<() => void>>;
let watchEarnPositions: ReturnType<typeof vi.fn<() => () => void>>;
let earnPositions: EarnPosition[] = [];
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

beforeEach(() => {
	vi.resetModules();
	price = undefined;
	stale = [];
	trovesError = null;
	activeTroves = [trove];
	stats = null;
	branchDebts = null;
	trovesSource = 'subgraph';
	unlistedCount = 0;
	unindexedCount = 0;
	sboldOn = false;
	yboldOn = false;
	sbold = {
		fetchStats: vi.fn(),
		apr: null,
		totalBold: null,
		statsLoading: false
	};

	figuresLoading = false;
	bracketsLoading = false;
	stopWatching = vi.fn<() => void>();
	watchLiveData = vi.fn<() => () => void>(() => stopWatching);
	stopWatchingDeposits = vi.fn<() => void>();
	watchEarnPositions = vi.fn<() => () => void>(() => stopWatchingDeposits);
	earnPositions = [];

	airdropOn = false;
	fetchAirdropVaults = vi.fn().mockResolvedValue([]);
	vi.doMock('#lib/internals/earn/airdropVaults.js', () => ({
		isAirdropVaultsEnabled: () => airdropOn,
		fetchAirdropVaults
	}));
	vi.doMock('#lib/models/facts/deployment.js', async (importOriginal) => ({
		...(await importOriginal<typeof import('#lib/models/facts/deployment.js')>()),
		isSboldEnabled: () => sboldOn,
		isYboldEnabled: () => yboldOn
	}));
	vi.doMock(
		'#lib/stores/index.js',
		() =>
			({
				wallet: {
					address: ACCOUNT,
					isConnected: true,
					connect: vi.fn(),
					onContextChange: () => () => {}
				},
				positions: {
					get earnPositions() {
						return earnPositions;
					},
					earnLoading: false,
					fetchEarnPositions: vi.fn(),
					watchEarnPositions: () => watchEarnPositions(),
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
					get source() {
						return trovesSource;
					},
					get unlistedCount() {
						return unlistedCount;
					},
					get unindexedCount() {
						return unindexedCount;
					},
					addTrove: vi.fn(),
					loading: false,
					fetchTroves: vi.fn(),
					watchLiveData: () => watchLiveData(),
					clear: vi.fn()
				},
				protocolStats: {
					get figuresLoading() {
						return figuresLoading;
					},
					get bracketsLoading() {
						return bracketsLoading;
					},
					get stats(): ProtocolStats | null {
						if (!branchDebts) return null;
						const branches = (['ETH', 'WSTETH', 'RETH'] as const).map((symbol, i) => ({
							collateralIndex: i,
							collateralSymbol: symbol,
							totalDebt: branchDebts![i] ?? null,
							activeTroves: 1
						}));
						return {
							branches,
							totalDebt: branches.every((b) => b.totalDebt !== null)
								? branches.reduce((sum, b) => sum + (b.totalDebt ?? 0n), 0n)
								: null,
							totalActiveTroves: 3
						};
					},
					fetchStats: vi.fn()
				},
				liquityStats: {
					get stats() {
						return stats;
					},
					fetchStats: vi.fn(),
					getAvgInterestRate: () => null,
					getSpApy: () => null,
					getSpApy7d: () => null
				},
				sbold
			}) satisfies StoresMock
	);
});

afterEach(() => {
	cleanup?.();
	vi.resetModules();
});

// "$-" and "-" read as a value, and as the dashboard's own placeholder
describe('dashboard protocol totals', () => {
	it(
		'shows — for totals that haven’t been read',
		async () => {
			const target = await mountPage();
			const stat = (label: string) =>
				[...target.querySelectorAll('.stat-card')]
					.find((el) => el.querySelector('.label')?.textContent?.trim() === label)
					?.querySelector('.value')
					?.textContent?.replace(/\s+/g, '');

			expect(stat('Total BOLD Minted')).toBe('—');
			expect(stat('Active Troves')).toBe('—');
		},
		MOUNT_TEST_TIMEOUT
	);

	// The totals are the chain's: they wait on its read, not on the
	// subgraph's brackets, which load (or fail) apart from them
	it(
		'waits on the branch figures only, not on the brackets',
		async () => {
			branchDebts = [10n ** 24n, 10n ** 24n, 10n ** 24n];
			bracketsLoading = true;
			const target = await mountPage();
			const stat = (label: string) =>
				[...target.querySelectorAll('.stat-card')]
					.find((el) => el.querySelector('.label')?.textContent?.trim() === label)
					?.querySelector('.value')
					?.textContent?.replace(/\s+/g, '');

			expect(stat('Total BOLD Minted')).toBe('$3.00M');
			expect(stat('Active Troves')).toBe('3');
			cleanup?.();

			figuresLoading = true;
			bracketsLoading = false;
			const loading = await mountPage();
			expect(
				[...loading.querySelectorAll('.stat-card')]
					.find((el) => el.querySelector('.label')?.textContent?.trim() === 'Active Troves')
					?.querySelector('.value')
					?.textContent?.trim()
			).toBe('…');
		},
		MOUNT_TEST_TIMEOUT
	);
});

describe('dashboard protocol debt', () => {
	// The Total Debt column is the fifth of a branch's row
	const debtCell = (target: HTMLElement, name: string) =>
		[...target.querySelectorAll('tbody tr')]
			.find((el) => el.textContent?.includes(name))
			?.querySelectorAll('td')[4]
			?.textContent?.trim();
	const minted = (target: HTMLElement) =>
		[...target.querySelectorAll('.stat-card')]
			.find((el) => el.querySelector('.label')?.textContent?.trim() === 'Total BOLD Minted')
			?.querySelector('.value')
			?.textContent?.replace(/\s+/g, '');

	it(
		'shows each branch’s debt and the total as compact figures',
		async () => {
			branchDebts = [15_300_000n * WAD, 8_120_000n * WAD, 750_500n * WAD];
			const target = await mountPage();

			expect(debtCell(target, 'Ethereum')).toBe('15.3M BOLD');
			expect(debtCell(target, 'Lido Staked ETH')).toBe('8.1M BOLD');
			expect(debtCell(target, 'Rocket Pool ETH')).toBe('750.5K BOLD');
			expect(minted(target)).toBe('$24.17M');
		},
		MOUNT_TEST_TIMEOUT
	);

	// A total over a branch that couldn't be read is not a total
	it(
		'shows a branch whose debt could not be read as — and leaves the total unknown',
		async () => {
			branchDebts = [15_300_000n * WAD, null, 750_500n * WAD];
			const target = await mountPage();

			expect(debtCell(target, 'Ethereum')).toBe('15.3M BOLD');
			expect(debtCell(target, 'Lido Staked ETH')).toBe('— BOLD');
			expect(minted(target)).toBe('—');
		},
		MOUNT_TEST_TIMEOUT
	);
});

describe('dashboard deposit cards', () => {
	const deposit = (overrides: Partial<EarnPosition>): EarnPosition => ({
		branchId: 1,
		symbol: 'WSTETH',
		deposit: 0n,
		initialDeposit: 1000n * WAD,
		collGain: 0n,
		yieldGain: 0n,
		...overrides
	});
	const earnCards = (target: HTMLElement) =>
		[...target.querySelectorAll('.position-card')].filter((el) =>
			el.textContent?.includes('Earn Position')
		);

	// Liquidations used the deposit up and paid it collateral: the card was the
	// only way to the claim, and it went
	it(
		'shows a deposit liquidations used up while it still has gains to claim',
		async () => {
			earnPositions = [
				deposit({ collGain: WAD / 3n }),
				deposit({ branchId: 2, symbol: 'RETH', yieldGain: 2n * WAD }),
				deposit({ branchId: 0, symbol: 'ETH' })
			];
			const cards = earnCards(await mountPage());

			expect(cards.map((card) => card.textContent?.includes('WSTETH'))).toEqual([true, false]);
			expect(cards[1]?.textContent).toContain('RETH');
		},
		MOUNT_TEST_TIMEOUT
	);

	it(
		'shows the amounts exactly, every digit on hover',
		async () => {
			earnPositions = [deposit({ deposit: 1000n * WAD + 7n, collGain: WAD / 4n })];
			const [card] = earnCards(await mountPage());

			const hovers = [...card!.querySelectorAll('.amount')].map((el) => el.getAttribute('title'));
			expect(hovers).toEqual(expect.arrayContaining(['1,000.000000000000000007', '0.25']));
		},
		MOUNT_TEST_TIMEOUT
	);

	// A liquidation against a pool, someone else's transaction, stayed off the
	// cards until the page was left (how often is the positions store's,
	// positions-store.test.ts)
	it(
		'reads the deposits again while it shows them, and stops when it is left',
		async () => {
			await mountPage();
			expect(watchEarnPositions).toHaveBeenCalledTimes(1);
			expect(stopWatchingDeposits).not.toHaveBeenCalled();

			cleanup?.();
			expect(stopWatchingDeposits).toHaveBeenCalledTimes(1);
		},
		MOUNT_TEST_TIMEOUT
	);
});

describe('dashboard loan cards', () => {
	// A redemption or liquidation by someone else stayed off the cards until
	// the page was left
	it(
		'reads the loans’ figures again once a block while it shows them, and stops when it is left',
		async () => {
			await mountPage();
			expect(watchLiveData).toHaveBeenCalledTimes(1);
			expect(stopWatching).not.toHaveBeenCalled();

			cleanup?.();
			expect(stopWatching).toHaveBeenCalledTimes(1);
		},
		MOUNT_TEST_TIMEOUT
	);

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

	// It came from a subgraph query for the branch's MCR, which no other page
	// asks, over a hardcoded table that read 110 for a branch it didn't list
	it(
		'shows each branch’s maximum LTV as the inverse of its MCR',
		async () => {
			const target = await mountPage();

			const maxLtv = (name: string) =>
				[...target.querySelectorAll('tbody tr')]
					.find((el) => el.textContent?.includes(name))
					?.textContent?.match(/\d+\.\d%/g);
			expect(maxLtv('Ethereum')).toContain('90.9%');
			expect(maxLtv('Lido Staked ETH')).toContain('83.3%');
			expect(maxLtv('Rocket Pool ETH')).toContain('83.3%');
		},
		MOUNT_TEST_TIMEOUT
	);

	// The cell set a maximum of two decimals and no minimum: $2,413.50 showed
	// as $2,413.5 beside $3,019.09
	it(
		'shows a price with two decimals, also when the second is a zero',
		async () => {
			price = 2413.5;
			const target = await mountPage();

			const row = [...target.querySelectorAll('tbody tr')].find((el) =>
				el.textContent?.includes('Lido Staked ETH')
			);
			const priceCell = [...row!.querySelectorAll('td')]
				.map((td) => td.textContent?.trim())
				.find((text) => text?.startsWith('$'));
			expect(priceCell).toBe('$2,413.50');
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

	// The chain's listing can miss loans: "no positions" would be wrong
	it(
		'says the loans come from the chain, and not that there are none, while some are unlisted',
		async () => {
			activeTroves = [];
			trovesSource = 'chain';
			unlistedCount = 1;
			const target = await mountPage();

			expect(target.textContent).toContain('Loans listed from the chain');
			expect(target.textContent).toContain("One of them couldn't be listed.");
			expect(target.textContent).not.toContain("You don't have any positions yet");
		},
		MOUNT_TEST_TIMEOUT
	);

	// The subgraph runs behind the chain: a loan opened a minute ago is not in
	// its answer, and the page said "You don't have any positions yet" with an
	// Open button
	it(
		'says the subgraph is behind, and not that there are none, while the chain holds loans it lacks',
		async () => {
			activeTroves = [];
			trovesSource = 'subgraph';
			unlistedCount = 1;
			const target = await mountPage();

			expect(target.textContent).toContain('The subgraph is behind the chain');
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

describe('dashboard earn table: vaults and external yield', () => {
	const vault = (link: string, weeklyApr: bigint | null, tvl: bigint | null) => ({
		protocol: 'p',
		asset: 'a',
		link,
		weeklyApr,
		totalApr: '',
		tvl
	});

	// Stats API figures are 1e18 fractions and token amounts
	const API_STATS: Partial<LiquityStats> = {
		sBOLD: vault('https://liquity.app/earn/sbold', 45_983_022_630_911_925n, 3_822_330n * WAD),
		yBOLD: vault(
			'https://yearn.fi/v3/1/0xyBOLD-from-api',
			47_538_000_000_000_000n,
			6_775_790n * WAD
		),
		boldYield: [
			{
				protocol: 'Uniswap v4',
				asset: 'BOLD/USDC',
				link: 'https://app.merkl.xyz/opportunity',
				weeklyApr: 68_750_474_483_697_660n,
				tvl: 4_296_801n * WAD
			},
			{
				protocol: 'Curve',
				asset: 'BOLD/LUSD',
				link: 'javascript:alert(1)',
				weeklyApr: null,
				tvl: null
			}
		]
	};

	function row(target: HTMLElement, name: string) {
		const found = [...target.querySelectorAll('tbody tr')].find((el) =>
			el.textContent?.includes(name)
		);
		if (!found) throw new Error(`no row for ${name}`);
		return found;
	}

	function cells(el: Element) {
		return [...el.querySelectorAll('td')].map((td) => td.textContent?.replace(/\s+/g, '').trim());
	}

	it(
		'shows no vault rows and no external yield while those are off or empty',
		async () => {
			const target = await mountPage();

			expect(target.textContent).not.toContain('sBOLD Vault');
			expect(target.textContent).not.toContain('yBOLD Vault');
			expect(target.textContent).not.toContain('Top External Yield');
		},
		MOUNT_TEST_TIMEOUT
	);

	it(
		'shows sBOLD with its weighted APR and on-chain TVL, and the weekly APR from the API',
		async () => {
			sboldOn = true;
			stats = API_STATS;
			Object.assign(sbold, { apr: 6.2, totalBold: 2_500_000n * WAD });
			const target = await mountPage();

			expect(sbold.fetchStats).toHaveBeenCalled();
			const sboldRow = row(target, 'sBOLD Vault');
			expect(cells(sboldRow).slice(1, 4)).toEqual(['6.2%', '4.6%', '$2.5M']);
			// The pool rows above show the current APR; the vault's is an average
			expect(sboldRow.querySelectorAll('td')[1]?.getAttribute('title')).toContain('1-day average');
			expect(target.textContent).not.toContain('yBOLD Vault');
		},
		MOUNT_TEST_TIMEOUT
	);

	it(
		'shows yBOLD with the API figures, linked to the API link',
		async () => {
			yboldOn = true;
			stats = API_STATS;
			const target = await mountPage();

			const yboldRow = row(target, 'yBOLD Vault');
			expect(cells(yboldRow).slice(1, 4)).toEqual(['—', '4.8%', '$6.8M']);
			expect(yboldRow.querySelector('a')?.getAttribute('href')).toBe(
				'https://yearn.fi/v3/1/0xyBOLD-from-api'
			);
			expect(target.textContent).not.toContain('sBOLD Vault');
		},
		MOUNT_TEST_TIMEOUT
	);

	it(
		'shows the vault figures it lacks as "—", and the configured yBOLD page for a bad link',
		async () => {
			sboldOn = true;
			yboldOn = true;
			stats = { yBOLD: vault('javascript:alert(1)', null, null) };
			const target = await mountPage();

			expect(cells(row(target, 'sBOLD Vault')).slice(1, 4)).toEqual(['—', '—', '—']);
			const yboldRow = row(target, 'yBOLD Vault');
			expect(cells(yboldRow).slice(1, 4)).toEqual(['—', '—', '—']);
			expect(yboldRow.querySelector('a')?.getAttribute('href')).toBe(
				'https://yearn.fi/v3/1/0x9F4330700a36B29952869fac9b33f45EEdd8A3d8'
			);
		},
		MOUNT_TEST_TIMEOUT
	);

	it(
		'lists the external yield sources, linking only the https ones',
		async () => {
			stats = API_STATS;
			const target = await mountPage();

			expect(target.textContent).toContain('Top External Yield');
			const uniswap = row(target, 'Uniswap v4 BOLD/USDC');
			expect(cells(uniswap).slice(1, 3)).toEqual(['6.9%', '$4.3M']);
			expect(uniswap.querySelector('a')?.getAttribute('href')).toBe(
				'https://app.merkl.xyz/opportunity'
			);
			const curve = row(target, 'Curve BOLD/LUSD');
			expect(cells(curve).slice(1, 3)).toEqual(['—', '—']);
			expect(curve.querySelector('a')).toBeNull();
		},
		MOUNT_TEST_TIMEOUT
	);
});

describe('dashboard earn table: airdrop vaults', () => {
	const IPOR = 'https://app.ipor.io/fusion/ethereum/0xb9e806e8f2d94c015ffefa90cd24ecce18f1663c';

	it(
		'lists the vaults under the earn table, with their icons and links',
		async () => {
			airdropOn = true;
			fetchAirdropVaults.mockResolvedValue([
				{
					name: 'IPOR Liquity ETH Carry',
					link: IPOR,
					icon: 'https://api.liquity.org/v2/airdrop-vaults/icons/ipor.svg'
				},
				{ name: 'No Icon Vault', link: 'https://vault.example/', icon: null }
			]);
			const target = await mountPage();

			await vi.waitFor(() => expect(target.querySelectorAll('.airdrop-vault')).toHaveLength(2));
			const [ipor, plain] = target.querySelectorAll('.airdrop-vault');
			expect(ipor!.textContent).toContain('IPOR Liquity ETH Carry');
			expect(ipor!.querySelector('img')?.getAttribute('src')).toBe(
				'https://api.liquity.org/v2/airdrop-vaults/icons/ipor.svg'
			);
			expect(ipor!.querySelector('a')?.getAttribute('href')).toBe(IPOR);
			expect(plain!.querySelector('img')).toBeNull();
			// Right after the earn table, inside its section
			const earnTable = [...target.querySelectorAll('.table-container')].find((el) =>
				el.textContent?.includes('ETH Stability Pool')
			);
			expect(earnTable?.nextElementSibling?.classList.contains('airdrop-vaults')).toBe(true);
		},
		MOUNT_TEST_TIMEOUT
	);

	it(
		'fetches nothing while the list is off',
		async () => {
			const target = await mountPage();
			await Promise.resolve();

			expect(fetchAirdropVaults).not.toHaveBeenCalled();
			expect(target.querySelector('.airdrop-vaults')).toBeNull();
		},
		MOUNT_TEST_TIMEOUT
	);

	it.each([
		['is empty', () => fetchAirdropVaults.mockResolvedValue([])],
		['couldn’t be loaded', () => fetchAirdropVaults.mockRejectedValue(new Error('HTTP 503'))]
	])(
		'shows nothing when the list %s',
		async (_, setUp) => {
			airdropOn = true;
			setUp();
			const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
			const target = await mountPage();

			await vi.waitFor(() => expect(fetchAirdropVaults).toHaveBeenCalled());
			await new Promise((r) => setTimeout(r, 0));
			expect(target.querySelector('.airdrop-vaults')).toBeNull();
			consoleError.mockRestore();
		},
		MOUNT_TEST_TIMEOUT
	);
});

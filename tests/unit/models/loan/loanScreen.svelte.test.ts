import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { flushSync } from 'svelte';
import type { Loan } from '#lib/types/index.js';
import { WAD, makeTrove } from '../../../mocks/loanFixtures.js';

/**
 * The /loan layout's model (its page is tested through the DOM): the loan the
 * link names and what is decided from it, apart from the markup.
 */

const ACCOUNT = '0x1111111111111111111111111111111111111111' as const;

const world = $state({
	address: undefined as string | undefined,
	troves: [] as Loan[],
	source: 'subgraph' as 'subgraph' | 'chain',
	loading: false,
	shutBranches: [] as number[],
	price: 2000 as number | undefined
});
const refreshTroves = vi.fn();
const stopWatching = vi.fn();
const keepLiveFresh = vi.fn(() => stopWatching);
const addTrove = vi.fn();
const readSurplus = vi.fn();
const readReceiver = vi.fn();
const writeLoanMode = vi.fn();

vi.mock('#lib/stores/index.js', () => ({
	wallet: {
		get address() {
			return world.address;
		}
	},
	troves: {
		get troves() {
			return world.troves;
		},
		get source() {
			return world.source;
		},
		get loading() {
			return world.loading;
		},
		refresh: (...args: unknown[]) => refreshTroves(...args),
		keepLiveFresh: () => keepLiveFresh(),
		addTrove: (...args: unknown[]) => addTrove(...args)
	},
	prices: { getPrice: () => world.price },
	shutdown: { isBranchShutdown: (branchId: number) => world.shutBranches.includes(branchId) },
	protocolStats: { getDebtInFront: () => null }
}));
vi.mock('#lib/internals/troves/collSurplus.js', () => ({
	readCollateralSurplus: (...args: unknown[]) => readSurplus(...args)
}));
vi.mock('#lib/internals/troves/zapper.js', () => ({
	isLeverageZapperReceiver: (...args: unknown[]) => readReceiver(...args)
}));
vi.mock('#lib/utils/loanMode.js', async (importOriginal) => ({
	...(await importOriginal<typeof import('#lib/utils/loanMode.js')>()),
	readLoanMode: () => null,
	writeLoanMode: (...args: unknown[]) => writeLoanMode(...args)
}));

const { LoanScreen } = await import('#lib/models/loan/loanScreen.svelte.js');

const url = $state({ search: '?coll=0&trove=123', pathname: '/loan/colldebt/' });
let destroy: (() => void) | undefined;

function create() {
	let screen!: InstanceType<typeof LoanScreen>;
	destroy = $effect.root(() => {
		screen = new LoanScreen(() => ({
			searchParams: new URLSearchParams(url.search),
			pathname: url.pathname
		}));
	});
	flushSync();
	return screen;
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

const ethLoan = makeTrove();
const rethLoan = makeTrove({
	id: '2:123',
	collateralIndex: 2,
	collateralSymbol: 'RETH'
});

beforeEach(() => {
	vi.clearAllMocks();
	world.address = ACCOUNT;
	world.troves = [ethLoan];
	world.source = 'subgraph';
	world.loading = false;
	world.shutBranches = [];
	world.price = 2000;
	url.search = '?coll=0&trove=123';
	url.pathname = '/loan/colldebt/';
	readSurplus.mockResolvedValue(0n);
	readReceiver.mockResolvedValue(true);
	addTrove.mockResolvedValue(undefined);
});

afterEach(() => {
	destroy?.();
	destroy = undefined;
});

describe('LoanScreen', () => {
	describe('the loan', () => {
		it('is the one the link names, shown with the live price', () => {
			world.troves = [rethLoan, ethLoan];
			const screen = create();

			expect(screen.trove?.id).toBe('0:123');
			expect(screen.view).toMatchObject({ branchId: 0, collateralSymbol: 'ETH', troveId: '123' });
		});

		// A redemption or liquidation by someone else stayed off screen until
		// the page was left
		it('reads the loan’s figures again once a block while it is on screen, and stops when it goes', () => {
			create();
			expect(keepLiveFresh).toHaveBeenCalledTimes(1);
			expect(stopWatching).not.toHaveBeenCalled();

			destroy?.();
			destroy = undefined;
			expect(stopWatching).toHaveBeenCalledTimes(1);
		});

		it('reads nothing again without a wallet', () => {
			world.address = undefined;
			create();
			expect(keepLiveFresh).not.toHaveBeenCalled();
		});

		it('reads the whole account’s loans for the connected wallet, and again when it changes', () => {
			create();
			expect(refreshTroves).toHaveBeenLastCalledWith(ACCOUNT);

			world.address = '0x2222222222222222222222222222222222222222';
			flushSync();
			expect(refreshTroves).toHaveBeenLastCalledWith('0x2222222222222222222222222222222222222222');
		});

		it('hands its children the last loan while they are unmounted, and an error before any', () => {
			world.troves = [];
			const screen = create();
			expect(() => screen.loan).toThrow('before one was loaded');

			world.troves = [ethLoan];
			flushSync();
			const loaded = screen.loan;
			expect(loaded.troveId).toBe('123');

			world.troves = [];
			flushSync();
			expect(screen.view).toBeNull();
			expect(screen.loan).toBe(loaded);
		});

		it('is live only once the chain has been read for it', () => {
			world.troves = [makeTrove({ figures: 'indexed' })];
			const screen = create();
			expect(screen.liveFigures).toBe(false);

			world.troves = [makeTrove({ figures: 'failed' })];
			flushSync();
			expect(screen.liveFigures).toBe(false);

			world.troves = [makeTrove({ figures: 'live' })];
			flushSync();
			expect(screen.liveFigures).toBe(true);
		});
	});

	describe('looking up a loan the list lacks', () => {
		it('asks the store for it once, while the list comes from the chain', async () => {
			world.troves = [];
			world.source = 'chain';
			const screen = create();

			expect(addTrove).toHaveBeenCalledTimes(1);
			expect(addTrove).toHaveBeenCalledWith('123');
			expect(screen.lookupPending).toBe(true);
			await settle();
			expect(screen.lookupPending).toBe(false);

			world.loading = true;
			flushSync();
			world.loading = false;
			flushSync();
			expect(addTrove).toHaveBeenCalledTimes(1);
		});

		it('does not, while the subgraph lists them', () => {
			world.troves = [];
			create();

			expect(addTrove).not.toHaveBeenCalled();
		});
	});

	describe('whether the leverage zapper can lever it', () => {
		it('follows the chain’s answer once it lands', async () => {
			readReceiver.mockResolvedValue(false);
			world.troves = [makeTrove({ mightBeLeveraged: true })];
			const screen = create();
			// Until it lands, the subgraph’s flag stands in
			expect(screen.leverable).toBe(true);

			await vi.waitFor(() => expect(screen.leverable).toBe(false));
			expect(readReceiver).toHaveBeenCalledWith(0, 123n);
		});

		// The loan's figures are read again once a block, as a new object: the
		// answer went for the read, and with it the Leverage tab
		it('keeps the answer through a read of the loan’s figures', async () => {
			const screen = create();
			await vi.waitFor(() => expect(screen.leverable).toBe(true));
			expect(screen.tabs.map((t) => t.id)).toContain('leverage');

			world.troves = [makeTrove({ debt: 10_000n * WAD + 17_000000000000n })];
			flushSync();
			expect(screen.leverable).toBe(true);
			expect(screen.tabs.map((t) => t.id)).toContain('leverage');
			await settle();
			expect(readReceiver).toHaveBeenCalledTimes(1);
		});

		it('says so when the read failed and the flag does not stand in', async () => {
			readReceiver.mockRejectedValue(new Error('429'));
			vi.spyOn(console, 'error').mockImplementation(() => {});
			const screen = create();

			await vi.waitFor(() => expect(screen.leverableFailed).toBe(true));
			expect(screen.leverable).toBeNull();
			expect(screen.defaultTab).toBe('colldebt');

			// The subgraph flags it: that stands in, though the read failed. The
			// same trove read again is not asked again
			world.troves = [makeTrove({ mightBeLeveraged: true })];
			flushSync();
			await settle();
			expect(readReceiver).toHaveBeenCalledTimes(1);
			expect(screen.leverable).toBe(true);
			expect(screen.leverableFailed).toBe(false);
		});

		it('opens a multiply position on Update Loan when the zapper cannot be asked', async () => {
			readReceiver.mockRejectedValue(new Error('429'));
			vi.spyOn(console, 'error').mockImplementation(() => {});
			const screen = create();
			screen.toggleMode();
			flushSync();
			expect(screen.mode).toBe('multiply');
			// Not known yet: the tab waits
			expect(screen.defaultTab).toBeNull();

			await vi.waitFor(() => expect(screen.leverableFailed).toBe(true));
			expect(screen.defaultTab).toBe('colldebt');
		});

		it('reads again on Retry', async () => {
			const screen = create();
			await vi.waitFor(() => expect(readReceiver).toHaveBeenCalledTimes(1));
			// Landed: a Retry while the read is still out joins it
			await settle();

			screen.retryLeverable();
			flushSync();
			await vi.waitFor(() => expect(readReceiver).toHaveBeenCalledTimes(2));
		});

		it('is not asked of a loan that has closed', async () => {
			world.troves = [makeTrove({ status: 'closed' })];
			create();
			await settle();

			expect(readReceiver).not.toHaveBeenCalled();
		});
	});

	describe('borrow or multiply', () => {
		it('guesses from how the loan was opened, and remembers a choice per loan on its branch', () => {
			world.troves = [makeTrove({ mightBeLeveraged: true }), rethLoan];
			const screen = create();
			expect(screen.mode).toBe('multiply');

			screen.toggleMode();
			flushSync();
			expect(screen.mode).toBe('borrow');
			expect(writeLoanMode).toHaveBeenCalledWith(0, '123', 'borrow');

			// The same trove id on another branch is another loan
			url.search = '?coll=2&trove=123';
			flushSync();
			expect(screen.trove?.id).toBe('2:123');
			expect(screen.mode).toBe('borrow');
			screen.toggleMode();
			flushSync();
			expect(writeLoanMode).toHaveBeenLastCalledWith(2, '123', 'multiply');

			url.search = '?coll=0&trove=123';
			flushSync();
			expect(screen.mode).toBe('borrow');
		});
	});

	describe('a loan that was liquidated', () => {
		const liquidated = (overrides: Partial<Loan> = {}) =>
			makeTrove({ status: 'liquidated', ...overrides });

		it('offers the collateral left over, which the ETH branch pays out as WETH', async () => {
			readSurplus.mockResolvedValue(5n * WAD);
			world.troves = [liquidated()];
			const screen = create();

			expect(screen.closedStatus).toBe('liquidated');
			await vi.waitFor(() => expect(screen.surplus.current).toBe(5n * WAD));
			expect(readSurplus).toHaveBeenCalledWith(0, ACCOUNT);
			expect(screen.surplusSymbol).toBe('WETH');
			expect(screen.surplusClaim(ACCOUNT)).toEqual({
				flowId: 'claimCollateralSurplus',
				account: ACCOUNT,
				branchId: 0
			});
		});

		it('names the collateral of another branch as it is', () => {
			world.troves = [makeTrove({ ...rethLoan, status: 'liquidated' })];
			url.search = '?coll=2&trove=123';
			const screen = create();

			expect(screen.surplusSymbol).toBe('RETH');
			expect(screen.surplusClaim(ACCOUNT)?.branchId).toBe(2);
		});

		it('offers nothing for a loan that is closed, or one that is open', async () => {
			world.troves = [makeTrove({ status: 'closed' })];
			const screen = create();
			expect(screen.closedStatus).toBe('closed');
			expect(screen.surplusClaim(ACCOUNT)).toBeNull();

			world.troves = [ethLoan];
			flushSync();
			await settle();
			expect(screen.closedStatus).toBeNull();
			expect(screen.surplusClaim(ACCOUNT)).toBeNull();
			expect(readSurplus).not.toHaveBeenCalled();
		});
	});

	describe('what the card shows of the loan', () => {
		it('says what redemptions took since the owner last changed it', () => {
			const since = new Date('2026-10-01T00:00:00Z');
			world.troves = [makeTrove({ redemptions: { count: 2, since, debt: 3n * WAD, coll: WAD } })];
			const screen = create();

			expect(screen.redemptions).toEqual({ count: 2, since, debt: 3n * WAD, coll: WAD });
		});

		it('works out the multiply view at the live price, and none without one', () => {
			const screen = create();
			// 10 ETH ($20,000) against 10,000 BOLD: twice the equity
			expect(screen.leveraged?.leverage).toBe(2);

			world.price = undefined;
			flushSync();
			expect(screen.leveraged?.leverage).toBeNull();
		});
	});

	describe('a branch in shutdown', () => {
		it('only restricts a loan that is loaded', () => {
			world.shutBranches = [0];
			world.troves = [];
			const screen = create();
			expect(screen.isShutdown).toBe(false);

			world.troves = [ethLoan];
			flushSync();
			expect(screen.isShutdown).toBe(true);

			world.shutBranches = [1];
			flushSync();
			expect(screen.isShutdown).toBe(false);
		});
	});

	describe('the tabs', () => {
		it('read the path, and leave out Leverage for a loan the zapper cannot lever', async () => {
			readReceiver.mockResolvedValue(false);
			const screen = create();

			expect(screen.currentTab).toBe('colldebt');
			expect(screen.tabTitle).toBe('Update Loan - Manage Loan');
			await vi.waitFor(() =>
				expect(screen.tabs.map((tab) => tab.id)).toEqual(['colldebt', 'rate', 'close'])
			);

			url.pathname = '/loan/close/';
			flushSync();
			expect(screen.currentTab).toBe('close');
		});

		it('leave out Leverage for a zombie loan, though the zapper could', async () => {
			world.troves = [makeTrove({ isZombie: true })];
			const screen = create();
			await settle();

			expect(screen.isZombie).toBe(true);
			expect(screen.tabs.map((tab) => tab.id)).toEqual(['colldebt', 'rate', 'close']);
		});

		it('open a multiply position on Leverage once the zapper is known to lever it', async () => {
			world.troves = [makeTrove({ mightBeLeveraged: true })];
			const screen = create();

			await vi.waitFor(() => expect(readReceiver).toHaveBeenCalled());
			await settle();
			expect(screen.defaultTab).toBe('leverage');
		});
	});
});

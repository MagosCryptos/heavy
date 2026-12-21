import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { standInFlowContext } from '../../mocks/flowContext.js';
import type { Loan } from '#lib/types/index.js';
import type { StateMock } from '../../mocks/stateMock.js';

// The flow context what is mounted takes: its `start` is a test's to set, and
// starts nothing otherwise
let flowContext: ReturnType<typeof standInFlowContext<ReturnType<typeof vi.fn>>> =
	standInFlowContext(vi.fn().mockResolvedValue(true));
beforeEach(() => {
	flowContext = standInFlowContext(vi.fn().mockResolvedValue(true));
});

/**
 * What the /loan layout takes from its URL and its loan, and gives its tabs
 * (backlog N46: the decisions moved to state/loans/loanRoute.ts; these check the
 * layout uses them): the tab the path names, the linked loan looked up when
 * the chain's listing missed it, and the tab /loan opens on.
 */

const WAD = 10n ** 18n;
const ACCOUNT = '0x1111111111111111111111111111111111111111';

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

const ethLoan = makeTrove({ id: '0:5', troveId: '5' });
const rethLoan = makeTrove({
	id: '2:2',
	troveId: '2',
	collateralIndex: 2,
	collateralSymbol: 'RETH'
});
const zombieLoan = makeTrove({
	id: '1:3',
	troveId: '3',
	collateralIndex: 1,
	collateralSymbol: 'WSTETH',
	debt: 1500n * WAD,
	isZombie: true
});

interface TrovesState {
	troves: Loan[];
	source: 'subgraph' | 'chain';
	reading: boolean;
}

let state: TrovesState;
let addTrove: ReturnType<typeof vi.fn>;
let readLeverable: ReturnType<typeof vi.fn>;
let cleanup: (() => void) | null = null;

const MOUNT_TEST_TIMEOUT = 30_000;

async function mountHost(path: string) {
	vi.doMock('$app/state', () => {
		const [pathname, search = ''] = path.split('?');
		return {
			page: { url: new URL(`http://localhost${pathname}${search ? `?${search}` : ''}`), params: {} }
		};
	});
	const { mount, unmount, flushSync } = await import('svelte');
	const Host = (await import('../../mocks/LoanLayoutHost.svelte')).default;
	const FlowContextHost = (await import('../../mocks/FlowContextHost.svelte')).default;

	const target = document.createElement('div');
	document.body.appendChild(target);
	const component = mount(FlowContextHost, { target, props: { Inner: Host, flowContext } });
	flushSync();

	cleanup = () => {
		unmount(component);
		target.remove();
		cleanup = null;
	};
	return { target, flushSync };
}

const probe = (target: HTMLElement, name: 'default-tab' | 'loan' | 'mode') =>
	target.querySelector(`.probe-${name}`)?.textContent;
const tick = () => new Promise((resolve) => setTimeout(resolve, 0));

describe('/loan: what the layout takes from the URL and the loan', () => {
	beforeEach(async () => {
		vi.resetModules();
		localStorage.clear();
		const { createReactiveState } = await import('../../mocks/reactiveState.svelte.js');
		state = createReactiveState<TrovesState>({
			troves: [ethLoan, rethLoan, zombieLoan],
			source: 'subgraph',
			reading: false
		});

		addTrove = vi.fn().mockResolvedValue({ kind: 'notFound' });
		readLeverable = vi.fn().mockResolvedValue(true);
		vi.doMock(
			'#lib/state/index.js',
			() =>
				({
					wallet: { address: ACCOUNT, isConnected: true, onContextChange: () => () => {} },
					troves: {
						get troves() {
							return state.troves;
						},
						get activeTroves() {
							return state.troves.filter((t) => t.status === 'active');
						},
						get source() {
							return state.source;
						},
						get reading() {
							return state.reading;
						},
						addTrove,
						refresh: vi.fn(),
						refreshLive: vi.fn()
					},
					prices: { getPrice: () => 3000, isStale: () => false },
					shutdown: { isBranchShutdown: () => false },
					protocolStats: {
						refresh: vi.fn(),
						getDebtInFront: () => null
					}
				}) satisfies StateMock
		);
		vi.doMock('#lib/internals/troves/collSurplus.js', () => ({
			readCollateralSurplus: vi.fn().mockResolvedValue(0n)
		}));
		vi.doMock('#lib/internals/troves/zapper.js', async (importOriginal) => ({
			...(await importOriginal<typeof import('#lib/internals/troves/zapper.js')>()),
			isLeverageZapperReceiver: readLeverable
		}));
	});

	afterEach(() => {
		cleanup?.();
		vi.resetModules();
		document.title = '';
	});

	describe('the tab the path names', () => {
		it(
			'is the browser’s tab title and the active tab',
			async () => {
				const { target } = await mountHost('/loan/rate/?coll=0&trove=5');

				expect(document.title).toBe('Interest Rate - Manage Loan - MagosCryptos');
				expect(
					target.querySelector('[role="tab"][aria-selected="true"]')?.textContent?.trim()
				).toBe('Interest Rate');
			},
			MOUNT_TEST_TIMEOUT
		);

		// /loan itself is no tab: its page sends the user to the loan's default one
		it(
			'is no tab on /loan itself, and the page alone is titled',
			async () => {
				const { target } = await mountHost('/loan/?coll=0&trove=5');

				expect(document.title).toBe('Manage Loan - MagosCryptos');
				expect(target.querySelector('[role="tab"][aria-selected="true"]')).toBeNull();
			},
			MOUNT_TEST_TIMEOUT
		);
	});

	describe('a loan the link names that the list lacks', () => {
		const link = '/loan/colldebt/?coll=1&trove=999';

		it(
			'is looked up by its trove id once the chain’s listing is in, and only once',
			async () => {
				state.source = 'chain';
				const { target, flushSync } = await mountHost(link);
				await tick();

				expect(addTrove).toHaveBeenCalledTimes(1);
				expect(addTrove).toHaveBeenCalledWith('999');

				// The listing refreshes and comes back with the same loans: the same
				// loan is not asked for again
				state.reading = true;
				flushSync();
				state.reading = false;
				flushSync();
				await tick();
				expect(addTrove).toHaveBeenCalledTimes(1);
				expect(target.textContent).toContain("isn't among the ones found on the chain");
			},
			MOUNT_TEST_TIMEOUT
		);

		it(
			'waits for the listing to load first',
			async () => {
				state.source = 'chain';
				state.reading = true;
				const { flushSync } = await mountHost(link);
				await tick();
				expect(addTrove).not.toHaveBeenCalled();

				state.reading = false;
				flushSync();
				await tick();
				expect(addTrove).toHaveBeenCalledWith('999');
			},
			MOUNT_TEST_TIMEOUT
		);

		// The subgraph lists no loan its owner closed: right after a close the page
		// said "No loan found for this account", and so did a link to the loan
		it.each([
			['closed', 'This loan is closed.', 'View Account'],
			['notYours', 'This loan belongs to another account.', 'View Account'],
			['notFound', 'No loan found for this account.', 'Open a Position']
		])(
			'is said to be what the chain says it is, with the list from the subgraph: %s',
			async (kind, said, offered) => {
				addTrove.mockResolvedValue({ kind });
				const { target, flushSync } = await mountHost(link);
				await tick();
				flushSync();

				expect(addTrove).toHaveBeenCalledWith('999');
				const page = target.querySelector('.loan-state')!;
				expect(page.querySelector('p')?.textContent?.trim()).toBe(said);
				expect(page.querySelector('button')?.textContent?.trim()).toBe(offered);
			},
			MOUNT_TEST_TIMEOUT
		);

		it(
			'is not looked up when the chain’s listing had the loan',
			async () => {
				state.source = 'chain';
				await mountHost('/loan/colldebt/?coll=0&trove=5');
				await tick();

				expect(addTrove).not.toHaveBeenCalled();
			},
			MOUNT_TEST_TIMEOUT
		);

		it(
			'is not looked up by a link that names no trove',
			async () => {
				state.source = 'chain';
				await mountHost('/loan/colldebt/?id=1:999');
				await tick();

				expect(addTrove).not.toHaveBeenCalled();
			},
			MOUNT_TEST_TIMEOUT
		);

		it(
			'says so while it is being looked up, and that it was not found once it was',
			async () => {
				state.source = 'chain';
				let finish!: () => void;
				addTrove.mockReturnValue(
					new Promise((resolve) => (finish = () => resolve({ kind: 'notFound' })))
				);
				const { target, flushSync } = await mountHost(link);
				await tick();
				expect(target.textContent).toContain('Loading your loan');

				finish();
				await tick();
				flushSync();
				expect(target.textContent).not.toContain('Loading your loan');
			},
			MOUNT_TEST_TIMEOUT
		);

		it(
			'is logged, and no longer waited for, when the lookup fails',
			async () => {
				const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
				state.source = 'chain';
				addTrove.mockRejectedValue(new Error('rpc down'));
				const { target, flushSync } = await mountHost(link);
				await tick();
				await tick();
				flushSync();

				expect(logged).toHaveBeenCalledWith(
					'Failed to look up the linked loan:',
					expect.any(Error)
				);
				expect(target.textContent).not.toContain('Loading your loan');
				logged.mockRestore();
			},
			MOUNT_TEST_TIMEOUT
		);
	});

	// A link that names no loan shows the account's first open one: another took
	// its place (the wallet switched, a loan closed) under what was typed for it
	it(
		'starts the tab anew for another loan, and keeps it as the same one is read again',
		async () => {
			const { target, flushSync } = await mountHost('/loan/colldebt/');
			const typed = () => target.querySelector<HTMLInputElement>('.probe-typed')!;
			typed().value = '1000';

			state.troves = [{ ...ethLoan, debt: 10_001n * WAD }, rethLoan];
			flushSync();
			expect(typed().value).toBe('1000');

			state.troves = [rethLoan];
			flushSync();
			expect(typed().value).toBe('');
		},
		MOUNT_TEST_TIMEOUT
	);

	describe('the tab /loan opens on', () => {
		// A multiply position opens on Leverage, once the zapper is known to lever it
		const multiply = (branchId: number, troveId: string) =>
			localStorage.setItem(`heavy:loan-mode:${branchId}:${troveId}`, 'multiply');

		it(
			'is Leverage for a multiply position the zapper can lever',
			async () => {
				multiply(2, '2');
				const { target } = await mountHost('/loan/?coll=2&trove=2');

				await vi.waitFor(() => expect(probe(target, 'default-tab')).toBe('leverage'));
			},
			MOUNT_TEST_TIMEOUT
		);

		it(
			'is Update Loan for a loan shown as a BOLD loan',
			async () => {
				const { target } = await mountHost('/loan/?coll=2&trove=2');
				await vi.waitFor(() => expect(readLeverable).toHaveBeenCalled());
				await tick();

				expect(probe(target, 'mode')).toBe('borrow');
				expect(probe(target, 'default-tab')).toBe('colldebt');
			},
			MOUNT_TEST_TIMEOUT
		);

		it(
			'is not known while the zapper is still being asked',
			async () => {
				multiply(2, '2');
				readLeverable.mockReturnValue(new Promise(() => {}));
				const { target } = await mountHost('/loan/?coll=2&trove=2');
				await tick();

				expect(probe(target, 'default-tab')).toBe('null');
			},
			MOUNT_TEST_TIMEOUT
		);

		it(
			'is Update Loan for a multiply position the zapper cannot lever',
			async () => {
				multiply(2, '2');
				readLeverable.mockResolvedValue(false);
				const { target } = await mountHost('/loan/?coll=2&trove=2');

				await vi.waitFor(() => expect(probe(target, 'default-tab')).toBe('colldebt'));
			},
			MOUNT_TEST_TIMEOUT
		);

		it(
			'is Update Loan for a multiply position when it could not be found out',
			async () => {
				const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
				multiply(2, '2');
				readLeverable.mockRejectedValue(new Error('rpc down'));
				const { target } = await mountHost('/loan/?coll=2&trove=2');

				await vi.waitFor(() => expect(probe(target, 'default-tab')).toBe('colldebt'));
				logged.mockRestore();
			},
			MOUNT_TEST_TIMEOUT
		);

		it(
			'is Update Loan for a zombie, which cannot be levered',
			async () => {
				multiply(1, '3');
				const { target } = await mountHost('/loan/?coll=1&trove=3');
				await vi.waitFor(() => expect(readLeverable).toHaveBeenCalled());
				await tick();

				expect(probe(target, 'mode')).toBe('multiply');
				expect(probe(target, 'default-tab')).toBe('colldebt');
			},
			MOUNT_TEST_TIMEOUT
		);
	});

	it(
		'gives its child routes the loan the link names',
		async () => {
			const { target } = await mountHost('/loan/?coll=2&trove=2');

			expect(probe(target, 'loan')).toBe('2:2');
		},
		MOUNT_TEST_TIMEOUT
	);
});

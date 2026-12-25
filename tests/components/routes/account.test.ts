import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { standInFlowContext } from '../../mocks/flowContext.js';
import type { createReactiveWallet } from '../../mocks/reactiveWallet.svelte.js';
import type { StateMock } from '../../mocks/stateMock.js';
import { landFlow } from '../../mocks/flowLanded.js';
import { headAt, headMovingOn } from '../../mocks/blocks.js';
import { settled } from '../../mocks/settled.js';

/**
 * The account page: balances and every position, for the connected wallet
 * or any account a link names (?address=). It showed the connected
 * wallet's balances and surplus only; a failed balance read showed as 0.
 */

const OWN = '0x1111111111111111111111111111111111111111' as const;
const OTHER = '0x52908400098527886E0F7030069857D2E4169EE7' as const;
const LIQUIDATED_ID = '0x1b2c3d4e5f60718293';
const SWITCHED = '0x3333333333333333333333333333333333333333' as const;
const WAD = 10n ** 18n;
const TROVE_NFT_ETH = '0x000000000000000000000000000000000000001a';

// A reader the page calls with the account it shows
const reader = () => vi.fn<(...args: unknown[]) => Promise<unknown>>();
type Reader = ReturnType<typeof reader>;

let cleanup: (() => void) | null = null;
let wallet: ReturnType<typeof createReactiveWallet> & { disconnectWallet: () => void };
let state: {
	troves: { refresh: ReturnType<typeof vi.fn> };
	positions: { refresh: ReturnType<typeof vi.fn> };
	governance: Record<string, unknown> & { refreshUserState: ReturnType<typeof vi.fn> };
};
let readTokenBalances: Reader;
let getCollateralSurplus: ReturnType<typeof vi.fn<(branchId: number) => Promise<bigint>>>;
let startFlow: ReturnType<typeof vi.fn<(...args: unknown[]) => Promise<boolean>>>;
let readAccountTroves: Reader;
let readEarnPositions: Reader;
let readGovernanceUserState: Reader;
let readStakingRewards: Reader;
let getSboldPosition: Reader;
let goto: ReturnType<typeof vi.fn>;
let sboldEnabled = true;

const MOUNT_TEST_TIMEOUT = 30_000;

function trove(troveId: string, collIndex: number, status: string, extra = {}) {
	return {
		id: `${collIndex}:${troveId}`,
		troveId,
		collateralIndex: collIndex,
		collateralSymbol: ['ETH', 'WSTETH', 'RETH'][collIndex],
		status,
		deposit: 2n * WAD,
		debt: 3000n * WAD,
		interestRate: 5n * 10n ** 16n,
		interestRatePercent: 5,
		isInBatch: false,
		batchManager: null,
		createdAt: new Date(0),
		updatedAt: new Date(0),
		mightBeLeveraged: false,
		isZombie: false,
		lastInterestRateAdjTime: null,
		...extra
	};
}

function earn(symbol: string, branchId: number, deposit: bigint, collGain = 0n) {
	return { branchId, symbol, deposit, initialDeposit: deposit, collGain, yieldGain: 0n };
}

async function mountPage(search = '') {
	vi.doMock('$app/state', () => ({
		page: { url: new URL(`http://localhost/account/${search}`), params: {} }
	}));
	const { mount, unmount, flushSync } = await import('svelte');
	const Page = (await import('../../../src/routes/account/+page.svelte')).default;
	const FlowContextHost = (await import('../../mocks/FlowContextHost.svelte')).default;
	goto = (await import('$app/navigation')).goto as ReturnType<typeof vi.fn>;
	goto.mockClear();
	const target = document.createElement('div');
	document.body.appendChild(target);
	const component = mount(FlowContextHost, {
		target,
		props: {
			Inner: Page,
			flowContext: standInFlowContext((...args: unknown[]) => startFlow(...args))
		}
	});
	flushSync();
	cleanup = () => {
		unmount(component);
		target.remove();
		cleanup = null;
	};
	return { target, flushSync };
}

function balanceRows(target: HTMLElement) {
	return Object.fromEntries(
		[...target.querySelectorAll('.balance-item')].map((row) => [
			row.querySelector('.token-symbol')?.textContent?.trim(),
			row.textContent?.replace(/\s+/g, ' ').trim()
		])
	);
}

function cards(target: HTMLElement) {
	return [...target.querySelectorAll<HTMLElement>('.position-card')];
}

function button(target: HTMLElement, label: string) {
	return [...target.querySelectorAll('button')].find((b) => b.textContent?.trim() === label);
}

function text(el: Element | null | undefined) {
	return el?.textContent?.replace(/\s+/g, ' ').trim() ?? '';
}

beforeEach(async () => {
	vi.resetModules();
	const { createReactiveWallet } = await import('../../mocks/reactiveWallet.svelte.js');
	wallet = Object.assign(createReactiveWallet(OWN), { disconnectWallet: vi.fn() });

	readTokenBalances = reader().mockResolvedValue([
		{ symbol: 'ETH', name: 'Ethereum', balance: 2n * WAD },
		{ symbol: 'wstETH', name: 'Lido Staked ETH', balance: 3n * WAD },
		{ symbol: 'rETH', name: 'Rocket Pool ETH', balance: null },
		{ symbol: 'BOLD', name: 'BOLD Stablecoin', balance: 1500n * WAD - 1n },
		{ symbol: 'LQTY', name: 'LQTY Token', balance: 0n }
	]);
	getCollateralSurplus = vi.fn<(branchId: number) => Promise<bigint>>().mockResolvedValue(0n);
	startFlow = vi.fn<(...args: unknown[]) => Promise<boolean>>().mockResolvedValue(true);
	readAccountTroves = reader().mockResolvedValue({
		troves: [trove('0xa1', 0, 'active')],
		source: 'subgraph',
		unlistedCount: 0
	});
	readEarnPositions = reader().mockResolvedValue([
		earn('ETH', 0, 0n),
		earn('WSTETH', 1, 400n * WAD),
		earn('RETH', 2, 0n, WAD / 10n)
	]);
	readGovernanceUserState = reader().mockResolvedValue({
		unallocatedLQTY: 10n * WAD,
		unallocatedOffset: 0n,
		allocatedLQTY: 0n,
		allocatedOffset: 0n,
		stakedLQTY: 10n * WAD,
		stakedOffset: 0n,
		allocations: []
	});
	readStakingRewards = reader().mockResolvedValue({
		lusd: 12n * WAD,
		eth: WAD / 100n,
		staked: true
	});
	getSboldPosition = reader().mockResolvedValue({
		owner: OWN,
		sboldBalance: 90n * WAD,
		boldValue: 100n * WAD
	});

	state = {
		troves: { refresh: vi.fn() },
		positions: { refresh: vi.fn() },
		governance: {
			// The share's arithmetic is the state object's
			// (governance-state.test.ts); the page shows what it answers, for the
			// stake it was given
			totalStake: { lqty: 40n * WAD, offset: 0n },
			votingPowerShareOf: vi.fn(() => 0.25),
			refreshUserState: vi.fn()
		}
	};

	// Nothing here reads the chain but the block clock, which asks for the
	// head once a block time and beats for a new block
	vi.doMock('@wagmi/core', async (importOriginal) => ({
		...(await importOriginal<typeof import('@wagmi/core')>())
	}));
	vi.doMock('viem/actions', async (importOriginal) => ({
		...(await importOriginal<typeof import('viem/actions')>()),
		getBlock: headMovingOn()
	}));
	vi.doMock(
		'#lib/state/index.js',
		() =>
			({
				wallet,
				prices: { getPrice: () => 3000 },
				liquityStats: { getSpApy: () => 5 },
				...state
			}) satisfies StateMock
	);
	vi.doMock('#lib/internals/web3/index.js', async (importOriginal) => ({
		...(await importOriginal<typeof import('#lib/internals/web3/index.js')>()),
		readTokenBalances: (...args: unknown[]) => readTokenBalances(...args)
	}));
	vi.doMock('#lib/internals/troves/collSurplus.js', () => ({
		readCollateralSurplus: (branchId: number) => getCollateralSurplus(branchId)
	}));
	vi.doMock('#lib/internals/troves/accountTroves.js', () => ({
		readAccountTroves: (...args: unknown[]) => readAccountTroves(...args)
	}));
	vi.doMock('#lib/internals/earn/positions.js', () => ({
		readEarnPositions: (...args: unknown[]) => readEarnPositions(...args)
	}));
	vi.doMock('#lib/internals/governance/userState.js', async (importOriginal) => ({
		...(await importOriginal<typeof import('#lib/internals/governance/userState.js')>()),
		readGovernanceUserState: (...args: unknown[]) => readGovernanceUserState(...args)
	}));
	vi.doMock('#lib/internals/governance/stakingRewards.js', () => ({
		readStakingRewards: (...args: unknown[]) => readStakingRewards(...args)
	}));
	sboldEnabled = true;
	vi.doMock('#lib/state/deployment/deployment.js', async (importOriginal) => ({
		...(await importOriginal<typeof import('#lib/state/deployment/deployment.js')>()),
		isSboldEnabled: () => sboldEnabled
	}));
	vi.doMock('#lib/internals/sbold/vault.js', async (importOriginal) => ({
		...(await importOriginal<typeof import('#lib/internals/sbold/vault.js')>()),
		getSboldPosition: (...args: unknown[]) => getSboldPosition(...args)
	}));
});

afterEach(() => {
	cleanup?.();
	vi.resetModules();
});

describe('account page: the connected wallet', () => {
	it(
		'shows a balance it couldn’t read as "—", not 0',
		async () => {
			const { target } = await mountPage();
			await vi.waitFor(() => expect(Object.keys(balanceRows(target))).toHaveLength(5));

			const rows = balanceRows(target);
			expect(rows.rETH).toMatch(/—$/);
			expect(rows.rETH).not.toMatch(/\d/);
			expect(rows.wstETH).toContain('3');
			// Rounded to nearest it read 1,500.0000, which it is not
			expect(rows.BOLD).toMatch(/1,499\.9999 BOLD$/);
			expect(rows.LQTY).toMatch(/0(\.0+)? LQTY$/);
			expect(readTokenBalances).toHaveBeenCalledWith(OWN);
		},
		MOUNT_TEST_TIMEOUT
	);

	// It listed no positions at all (P8)
	it(
		'lists every position: loans, deposits, the stake and sBOLD',
		async () => {
			const { target } = await mountPage();
			await vi.waitFor(() => expect(cards(target)).toHaveLength(5));

			for (const read of [readAccountTroves, readEarnPositions, getSboldPosition]) {
				expect(read).toHaveBeenCalledWith(OWN);
			}
			expect(readGovernanceUserState).toHaveBeenCalledWith(OWN, []);

			const [loan, wsteth, reth, stake, sbold] = cards(target);
			// A loan of one's own opens its loan page
			expect(loan!.getAttribute('href')).toBe('/loan/colldebt/?coll=0&trove=0xa1');
			expect(loan!.getAttribute('target')).toBeNull();
			expect(text(wsteth)).toContain('400.00 BOLD');
			// A deposit liquidations used up, with gains left to claim
			expect(text(reth)).toContain('0.1000 RETH');
			expect(text(stake)).toContain('10.00 LQTY');
			expect(text(stake)).toMatch(/Voting power 25\.00 ?%/);
			expect(state.governance.votingPowerShareOf).toHaveBeenCalledWith(
				expect.objectContaining({ stakedLQTY: 10n * WAD })
			);
			expect(text(stake)).toContain('12.00 LUSD');
			expect(stake!.getAttribute('href')).toBe('/stake/');
			expect(text(sbold)).toContain('100.00 BOLD');
			expect(text(sbold)).toContain('90.00 sBOLD');
		},
		MOUNT_TEST_TIMEOUT
	);

	// The page must not load an account into the state objects: the loan page acts
	// on the troves state object, and a wallet switch clears them
	it(
		'leaves the account state objects alone',
		async () => {
			const { target } = await mountPage(`?address=${OTHER}`);
			await vi.waitFor(() => expect(cards(target).length).toBeGreaterThan(0));

			expect(state.troves.refresh).not.toHaveBeenCalled();
			expect(state.positions.refresh).not.toHaveBeenCalled();
			expect(state.governance.refreshUserState).not.toHaveBeenCalled();
		},
		MOUNT_TEST_TIMEOUT
	);

	it(
		'reloads for the new account on a wallet switch',
		async () => {
			const { target, flushSync } = await mountPage();
			await vi.waitFor(() => expect(cards(target)).toHaveLength(5));

			await vi.waitFor(() => expect(Object.keys(balanceRows(target))).toHaveLength(5));

			readAccountTroves.mockReturnValue(new Promise(() => {}));
			readTokenBalances.mockReturnValue(new Promise(() => {}));
			wallet.address = SWITCHED;
			flushSync();

			await vi.waitFor(() => expect(readAccountTroves).toHaveBeenLastCalledWith(SWITCHED));
			expect(readTokenBalances).toHaveBeenLastCalledWith(SWITCHED);
			// The previous account's cards and balances aren't left on screen
			// meanwhile
			expect(cards(target)).toHaveLength(0);
			expect(balanceRows(target)).toEqual({});
		},
		MOUNT_TEST_TIMEOUT
	);

	// It showed the stake's rewards as unknown ("—") until they landed
	it(
		'waits for the staking rewards before showing the positions',
		async () => {
			let resolveRewards: (value: unknown) => void = () => {};
			readStakingRewards.mockReturnValue(new Promise((resolve) => (resolveRewards = resolve)));
			const { target } = await mountPage();
			await vi.waitFor(() => expect(readAccountTroves).toHaveBeenCalled());
			await new Promise((resolve) => setTimeout(resolve, 0));
			expect(cards(target)).toHaveLength(0);

			resolveRewards({ lusd: 12n * WAD, eth: 0n });
			await vi.waitFor(() => expect(cards(target)).toHaveLength(5));
			expect(text(cards(target)[3])).toContain('12.00 LUSD');
		},
		MOUNT_TEST_TIMEOUT
	);

	it(
		'marks a loan redeemed below the minimum, and lists liquidated ones apart',
		async () => {
			readAccountTroves.mockResolvedValue({
				troves: [
					trove('0xa1', 0, 'redeemed', { isZombie: true }),
					trove(LIQUIDATED_ID, 1, 'liquidated'),
					trove('0xc3', 2, 'closed')
				],
				source: 'subgraph',
				unlistedCount: 0
			});
			const { target } = await mountPage();
			await vi.waitFor(() => expect(target.querySelector('.liquidated')).toBeTruthy());

			const loans = cards(target).filter((c) => text(c).includes('Borrow Position'));
			expect(loans).toHaveLength(1);
			expect(text(loans[0])).toContain('Redeemed below minimum');
			const liquidated = [...target.querySelectorAll('.liquidated li')];
			expect(liquidated).toHaveLength(1);
			expect(text(liquidated[0])).toContain('WSTETH loan 0x1b2c…8293');
			expect(liquidated[0]!.querySelector('a')?.getAttribute('href')).toBe(
				`/loan/colldebt/?coll=1&trove=${LIQUIDATED_ID}`
			);
		},
		MOUNT_TEST_TIMEOUT
	);

	it(
		'says which positions couldn’t be loaded, and retries them',
		async () => {
			readAccountTroves.mockRejectedValue(new Error('subgraph and RPC down'));
			const { target } = await mountPage();

			await vi.waitFor(() => expect(target.textContent).toContain("Couldn't load every position"));
			expect(target.textContent).toContain('The loans couldn');
			// The ones that loaded are still shown
			expect(cards(target)).toHaveLength(4);

			readAccountTroves.mockResolvedValue({
				troves: [trove('0xa1', 0, 'active')],
				source: 'subgraph',
				unlistedCount: 0
			});
			button(target, 'Retry')!.click();

			await vi.waitFor(() => expect(cards(target)).toHaveLength(5));
			expect(target.textContent).not.toContain("Couldn't load every position");
		},
		MOUNT_TEST_TIMEOUT
	);

	it(
		'says how many loans a chain listing missed',
		async () => {
			readAccountTroves.mockResolvedValue({ troves: [], source: 'chain', unlistedCount: 2 });
			const { target } = await mountPage();

			await vi.waitFor(() => expect(target.textContent).toContain('Loans listed from the chain'));
			expect(target.textContent).toContain("2 of them couldn't be listed.");
		},
		MOUNT_TEST_TIMEOUT
	);

	it(
		'says how many loans the subgraph hadn’t indexed, which the chain supplied',
		async () => {
			readAccountTroves.mockResolvedValue({
				troves: [],
				source: 'subgraph',
				unlistedCount: 1,
				unindexedCount: 2
			});
			const { target } = await mountPage();

			await vi.waitFor(() =>
				expect(target.textContent).toContain('The subgraph is behind the chain')
			);
			const text = target.textContent?.replace(/\s+/g, ' ');
			expect(text).toContain('2 loans aren’t in it yet, so they were read from the chain.');
			expect(text).toContain('One more couldn’t be listed.');
			expect(text).not.toContain("You don't have any open positions");
		},
		MOUNT_TEST_TIMEOUT
	);

	it(
		'reads the token balances again when a transaction changes them',
		async () => {
			await mountPage();
			await vi.waitFor(() => expect(readTokenBalances).toHaveBeenCalledWith(OWN));
			const reads = readTokenBalances.mock.calls.length;

			const { invalidate } = await import('#lib/web3state/index.js');
			await invalidate(['balances']);

			await vi.waitFor(() => expect(readTokenBalances.mock.calls.length).toBe(reads + 1));
		},
		MOUNT_TEST_TIMEOUT
	);

	it(
		'reads no sBOLD position, and lists none, with the vault off',
		async () => {
			sboldEnabled = false;
			const { target } = await mountPage();
			await vi.waitFor(() => expect(cards(target)).toHaveLength(4));

			expect(getSboldPosition).not.toHaveBeenCalled();
		},
		MOUNT_TEST_TIMEOUT
	);

	// The page's own readers of the stake named no transaction that changes
	// it: a stake or a claim left the card as it was until the page was left
	it(
		'reads the stake and its rewards again after a transaction that stakes',
		async () => {
			const { target } = await mountPage();
			await vi.waitFor(() => expect(cards(target)).toHaveLength(5));
			const reads = () =>
				[readGovernanceUserState, readStakingRewards].map((r) => r.mock.calls.length);
			const [stake, rewards] = reads();
			readGovernanceUserState.mockResolvedValue({
				unallocatedLQTY: 25n * WAD,
				unallocatedOffset: 0n,
				allocatedLQTY: 0n,
				allocatedOffset: 0n,
				stakedLQTY: 25n * WAD,
				stakedOffset: 0n,
				allocations: []
			});

			const { invalidate } = await import('#lib/web3state/index.js');
			await invalidate(['stake']);

			await vi.waitFor(() => expect(reads()).toEqual([stake! + 1, rewards! + 1]));
			await vi.waitFor(() => expect(target.textContent).toMatch(/Staked\s+25\.00\s+LQTY/));
		},
		MOUNT_TEST_TIMEOUT
	);

	// The ETH branch holds WETH, a token, and pays that: the page said ETH
	it(
		'names what the ETH branch pays WETH: a deposit’s gains and a surplus',
		async () => {
			readEarnPositions.mockResolvedValue([earn('ETH', 0, WAD, WAD / 4n)]);
			getCollateralSurplus.mockImplementation(async (branchId: number) =>
				branchId === 0 ? WAD / 2n : branchId === 2 ? WAD / 2n : 0n
			);
			const { target } = await mountPage();

			const deposit = await vi.waitFor(() => {
				const found = cards(target).find((card) => text(card).includes('Earn Position'));
				expect(found).toBeTruthy();
				return found;
			});
			expect(text(deposit)).toContain('0.2500 WETH');
			await vi.waitFor(() => expect(target.querySelectorAll('.surplus-item')).toHaveLength(2));
			const names = [...target.querySelectorAll('.surplus-item .token-name')].map((el) =>
				el.textContent?.trim()
			);
			expect(names).toEqual(['WETH', 'RETH']);
		},
		MOUNT_TEST_TIMEOUT
	);

	it(
		'reads the claimable collateral again once a claim is confirmed',
		async () => {
			getCollateralSurplus.mockImplementation(async (branchId: number) =>
				branchId === 1 ? WAD / 2n : 0n
			);
			const { target } = await mountPage();
			const claim = await vi.waitFor(() => {
				const found = button(target, 'Claim');
				expect(found).toBeTruthy();
				return found!;
			});
			claim.click();
			await vi.waitFor(() => expect(startFlow).toHaveBeenCalledTimes(1));
			expect(startFlow.mock.calls[0]![0]).toMatchObject({
				recipeId: 'claimCollateralSurplus',
				branchId: 1
			});

			getCollateralSurplus.mockResolvedValue(0n);
			await landFlow(startFlow.mock.calls[0]);

			await vi.waitFor(() => expect(target.querySelector('.surplus-item')).toBeNull());
		},
		MOUNT_TEST_TIMEOUT
	);

	// A claim whose preparation failed only went to the console
	it(
		'says why a surplus claim didn’t start',
		async () => {
			getCollateralSurplus.mockImplementation(async (branchId: number) =>
				branchId === 1 ? WAD / 2n : 0n
			);
			startFlow.mockRejectedValue(new Error('RPC unavailable'));
			const { target } = await mountPage();

			const claim = await vi.waitFor(() => {
				const found = button(target, 'Claim');
				expect(found).toBeTruthy();
				return found!;
			});
			claim.click();

			await vi.waitFor(() => expect(target.textContent).toContain('Transaction not started'));
			expect(target.textContent).toContain('Could not prepare the transaction: RPC unavailable');
		},
		MOUNT_TEST_TIMEOUT
	);

	it(
		'holds the claim button while the claim starts',
		async () => {
			getCollateralSurplus.mockImplementation(async (branchId: number) =>
				branchId === 1 ? WAD / 2n : 0n
			);
			let release!: (started: boolean) => void;
			startFlow.mockReturnValueOnce(new Promise<boolean>((resolve) => (release = resolve)));
			const { target } = await mountPage();
			await vi.waitFor(() => expect(button(target, 'Claim')).toBeTruthy());

			button(target, 'Claim')!.click();
			await vi.waitFor(() => expect(button(target, 'Claiming...')?.disabled).toBe(true));

			release(true);
			await vi.waitFor(() => expect(button(target, 'Claim')?.disabled).toBe(false));
		},
		MOUNT_TEST_TIMEOUT
	);

	// The alert is about the account whose claim it was
	it(
		'forgets a surplus claim that didn’t start when another account is shown',
		async () => {
			getCollateralSurplus.mockImplementation(async (branchId: number) =>
				branchId === 1 ? WAD / 2n : 0n
			);
			startFlow.mockRejectedValue(new Error('RPC unavailable'));
			const { target, flushSync } = await mountPage();
			await vi.waitFor(() => expect(button(target, 'Claim')).toBeTruthy());
			button(target, 'Claim')!.click();
			await vi.waitFor(() => expect(target.textContent).toContain('Transaction not started'));

			wallet.address = OTHER as `0x${string}`;
			flushSync();

			await vi.waitFor(() => expect(target.textContent).not.toContain('Transaction not started'));
		},
		MOUNT_TEST_TIMEOUT
	);

	// A failed read hid the section, so claimable collateral just wasn't shown
	it(
		'says when claimable collateral couldn’t be loaded, and retries',
		async () => {
			getCollateralSurplus.mockRejectedValue(new Error('429 Too Many Requests'));
			const { target } = await mountPage();

			await vi.waitFor(() =>
				expect(target.textContent).toContain("Couldn't load claimable collateral")
			);

			getCollateralSurplus.mockImplementation(async (branchId: number) =>
				branchId === 0 ? WAD : 0n
			);
			target.querySelector<HTMLButtonElement>('.surplus-section button')!.click();

			await vi.waitFor(() => expect(target.querySelector('.surplus-item')).toBeTruthy());
			expect(target.textContent).not.toContain("Couldn't load claimable collateral");
		},
		MOUNT_TEST_TIMEOUT
	);
});

// A liquidation or a redemption, someone else's transaction, stayed off the
// page until it was left
describe('account page: while it is open', () => {
	// A block lands: its head is pushed to the layer the page was loaded
	// with, as the app's subscription to new heads pushes one, and the
	// layer's own clock beats for it. Later than any head the mocked chain
	// says, so it is always a new block
	let pushed = 1_000_000n;
	const aBlockLands = async () =>
		(await import('#lib/web3state/index.js')).chainHeadSeen(headAt(++pushed));

	it(
		'reads the loans, deposits and claimable collateral again once a block, and stops when it is left',
		async () => {
			// What the first read listed, which a read again is given: the
			// subgraph is asked once for the account
			const listing = { account: OWN.toLowerCase(), source: 'chain', targets: [] };
			readAccountTroves.mockResolvedValue({
				troves: [trove('0xa1', 0, 'active')],
				source: 'subgraph',
				unlistedCount: 0,
				listing
			});
			const { target } = await mountPage();
			await vi.waitFor(() => expect(cards(target)).toHaveLength(5));
			expect(readAccountTroves).toHaveBeenLastCalledWith(OWN);
			const reads = () =>
				[readAccountTroves, readEarnPositions, getCollateralSurplus, readGovernanceUserState].map(
					(read) => read.mock.calls.length
				);
			const [loans, deposits, surplus, stake] = reads();

			await aBlockLands();
			// The stake too: a value made from a reader is read once a block
			await vi.waitFor(() =>
				expect(reads()).toEqual([loans! + 1, deposits! + 1, surplus! + 3, stake! + 1])
			);

			expect(readAccountTroves).toHaveBeenLastCalledWith(OWN, listing);

			// A showing ends a moment after the page that showed is gone: the
			// next block reads nothing
			cleanup?.();
			await settled();
			const left = reads();
			await aBlockLands();
			await settled();
			expect(reads()).toEqual(left);
		},
		MOUNT_TEST_TIMEOUT
	);

	it(
		'keeps the positions and the balances on screen while it reads them again',
		async () => {
			const { target } = await mountPage();
			await vi.waitFor(() => expect(cards(target)).toHaveLength(5));
			await vi.waitFor(() => expect(balanceRows(target).BOLD).toBeDefined());

			readAccountTroves.mockReturnValue(new Promise(() => {}));
			readEarnPositions.mockReturnValue(new Promise(() => {}));
			getCollateralSurplus.mockReturnValue(new Promise(() => {}));
			readTokenBalances.mockReturnValue(new Promise(() => {}));
			await aBlockLands();
			await vi.waitFor(() => expect(readEarnPositions.mock.calls.length).toBeGreaterThan(1));
			await vi.waitFor(() => expect(readTokenBalances.mock.calls.length).toBeGreaterThan(1));

			expect(cards(target)).toHaveLength(5);
			expect(target.textContent).not.toContain('Loading');
		},
		MOUNT_TEST_TIMEOUT
	);

	it(
		'keeps a failure on screen while it reads that section again',
		async () => {
			readEarnPositions.mockRejectedValue(new Error('RPC down'));
			const { target } = await mountPage();
			await vi.waitFor(() =>
				expect(target.textContent).toContain('The stability pool deposits couldn')
			);

			readEarnPositions.mockReturnValue(new Promise(() => {}));
			await aBlockLands();
			await vi.waitFor(() => expect(readEarnPositions.mock.calls.length).toBeGreaterThan(1));

			expect(target.textContent).toContain('The stability pool deposits couldn');
			expect(target.textContent).not.toContain('Loading positions');
		},
		MOUNT_TEST_TIMEOUT
	);
});

describe('account page: an account a link names', () => {
	it(
		'reads everything for that account, and leaves acting on it to its owner',
		async () => {
			getCollateralSurplus.mockImplementation(async (branchId: number) =>
				branchId === 0 ? WAD : 0n
			);
			const { target } = await mountPage(`?address=${OTHER.toLowerCase()}`);
			await vi.waitFor(() => expect(cards(target)).toHaveLength(5));
			await vi.waitFor(() => expect(target.querySelector('.surplus-item')).toBeTruthy());

			for (const read of [
				readTokenBalances,
				readAccountTroves,
				readEarnPositions,
				getSboldPosition
			]) {
				expect(read).toHaveBeenCalledWith(OTHER);
			}
			expect(target.querySelector('.wallet-address')?.getAttribute('title')).toBe(OTHER);
			expect(text(target.querySelector('.wallet-address')!)).toBe('0x5290…9EE7');
			expect(text(target)).toContain('Only its owner can claim it.');
			expect(button(target, 'Claim')).toBeUndefined();
			expect(button(target, 'Disconnect')).toBeUndefined();

			// Its loan links to the trove's NFT on the explorer, not the loan
			// page, which acts for the connected wallet
			const [loan, wsteth, , stake, sbold] = cards(target);
			expect(loan!.getAttribute('href')).toBe(`https://etherscan.io/nft/${TROVE_NFT_ETH}/161`);
			expect(loan!.getAttribute('target')).toBe('_blank');
			expect(loan!.getAttribute('rel')).toBe('noopener noreferrer');
			for (const card of [wsteth, stake, sbold]) expect(card!.tagName).toBe('DIV');

			expect(target.querySelector('.own-account-link')?.getAttribute('href')).toBe('/account/');
		},
		MOUNT_TEST_TIMEOUT
	);

	it(
		'keeps showing that account when the wallet switches',
		async () => {
			const { target, flushSync } = await mountPage(`?address=${OTHER}`);
			await vi.waitFor(() => expect(cards(target)).toHaveLength(5));
			const reads = readAccountTroves.mock.calls.length;

			wallet.address = SWITCHED;
			flushSync();
			wallet.address = undefined;
			flushSync();
			// A reload would start in a microtask
			await new Promise((resolve) => setTimeout(resolve, 0));

			expect(readAccountTroves).toHaveBeenCalledTimes(reads);
			expect(cards(target)).toHaveLength(5);
		},
		MOUNT_TEST_TIMEOUT
	);

	it(
		'is one’s own when it names the connected wallet',
		async () => {
			const { target } = await mountPage(`?address=${OWN}`);
			await vi.waitFor(() => expect(cards(target)).toHaveLength(5));

			expect(button(target, 'Disconnect')).toBeTruthy();
			expect(cards(target)[0]!.getAttribute('href')).toBe('/loan/colldebt/?coll=0&trove=0xa1');
		},
		MOUNT_TEST_TIMEOUT
	);

	it(
		'is shown without a wallet connected',
		async () => {
			wallet.address = undefined;
			const { target } = await mountPage(`?a=${OTHER}`);

			await vi.waitFor(() => expect(cards(target)).toHaveLength(5));
			expect(readAccountTroves).toHaveBeenCalledWith(OTHER);
			expect(button(target, 'Connect Wallet')).toBeUndefined();
		},
		MOUNT_TEST_TIMEOUT
	);

	it(
		'says when the address isn’t one, and reads nothing',
		async () => {
			// A mixed-case address whose checksum doesn't match
			const { target } = await mountPage(`?address=${OTHER.replace('E7', 'e7')}`);

			expect(target.textContent).toContain('Not an account address');
			expect(readAccountTroves).not.toHaveBeenCalled();
			expect(readTokenBalances).not.toHaveBeenCalled();
			expect(cards(target)).toHaveLength(0);
		},
		MOUNT_TEST_TIMEOUT
	);
});

describe('account page: viewing another account', () => {
	it(
		'opens the address typed, and refuses one that isn’t an address',
		async () => {
			const { target, flushSync } = await mountPage();
			const input = target.querySelector<HTMLInputElement>('.view-account input')!;
			const form = target.querySelector<HTMLFormElement>('.view-account')!;

			input.value = '0x1234';
			input.dispatchEvent(new Event('input', { bubbles: true }));
			flushSync();
			form.requestSubmit();
			flushSync();
			expect(target.textContent).toContain('Enter an account address: 0x and 40 hex digits.');
			expect(goto).not.toHaveBeenCalled();

			input.value = ` ${OTHER.toLowerCase()} `;
			input.dispatchEvent(new Event('input', { bubbles: true }));
			flushSync();
			form.requestSubmit();
			flushSync();
			expect(goto).toHaveBeenCalledWith(`/account/?address=${OTHER}`);
		},
		MOUNT_TEST_TIMEOUT
	);
});

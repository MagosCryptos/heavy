import { describe, it, expect, beforeEach, vi, afterEach } from 'vitest';
import { BLOCK_TIME_MS } from '#lib/utils/timing.js';
import { headByTheClock } from '../mocks/blocks.js';
import { settled } from '../mocks/settled.js';

// Mock wagmi
const mockReadContract = vi.fn();
const mockReadContracts = vi.fn();

vi.mock('@wagmi/core', () => ({
	getBlockNumber: async () => 1n,
	// A block each block time: what is read once a block is read again for a new one
	getBlock: () => headByTheClock(),
	getClient: () => undefined,
	readContract: (...args: unknown[]) => mockReadContract(...args),
	readContracts: (...args: unknown[]) => mockReadContracts(...args)
}));

// Mock web3 module
vi.mock('#lib/internals/web3/index.js', () => ({
	CHAIN_CONFIG: { id: 1, name: 'Ethereum' },
	wagmiConfig: {},
	// What the wallet state object's balances are made from, which nothing here shows
	readEthBalance: vi.fn(),
	readBoldBalance: vi.fn(),
	readLqtyBalance: vi.fn(),
	readCollateralBalance: vi.fn(),
	getProtocolContract: vi.fn(() => ({
		abi: [],
		address: '0xGovernanceContract'
	}))
}));

// Mock env with controllable URLs
let mockKnownInitiativesUrl = '';
let mockGovernanceUrl = '';

vi.mock('#lib/internals/web3/env.js', () => ({
	// The wallet state object keeps a collateral balance per branch: none here
	BRANCHES: [],
	get KNOWN_INITIATIVES_URL() {
		return mockKnownInitiativesUrl;
	},
	get LIQUITY_GOVERNANCE_URL() {
		return mockGovernanceUrl;
	}
}));

// Mock graphql client
const mockGraphqlRequest = vi.fn();

vi.mock('#lib/internals/graphql/client.js', () => ({
	graphQuery: (...args: unknown[]) => mockGraphqlRequest(...args)
}));

// Mock graphql queries
vi.mock('#lib/internals/graphql/queries/governance.js', () => ({
	GOVERNANCE_GLOBAL_DATA: 'GOVERNANCE_GLOBAL_DATA',
	GOVERNANCE_INITIATIVES_REGISTERED: 'GOVERNANCE_INITIATIVES_REGISTERED',
	USER_ALLOCATION_HISTORY: 'USER_ALLOCATION_HISTORY',
	TOTAL_ALLOCATION_HISTORY: 'TOTAL_ALLOCATION_HISTORY'
}));

// Mock BribeInitiative ABI
vi.mock('#lib/internals/abi/index.js', () => ({
	BribeInitiative: []
}));

// Mock fetch
const mockFetch = vi.fn();
global.fetch = mockFetch;

// Each read answers by what it asks: a multicall by the function its calls
// name, a subgraph query by its name. A refresh makes every read the state object
// has, so a test answers the ones it is about, and the others answer as a
// chain, a subgraph and an API with nothing on them would (beforeEach).
const multicalls = {
	/** The governance state: epoch, epochStart, globalState */
	epoch: vi.fn(),
	/** Each initiative's state */
	getInitiativeState: vi.fn(),
	/** Each initiative's vote totals */
	initiativeStates: vi.fn(),
	/** Which initiatives take bribes, when the governance API isn't configured */
	bribeToken: vi.fn(),
	/** Each bribe initiative's bribe for the epoch */
	bribeByEpoch: vi.fn(),
	/** The bribe tokens' symbols */
	symbol: vi.fn(),
	/** The account's votes on each initiative */
	lqtyAllocatedByUserToInitiative: vi.fn()
};
const subgraph = {
	GOVERNANCE_INITIATIVES_REGISTERED: vi.fn(),
	/** The id-only initiative list, and the total stake */
	GOVERNANCE_GLOBAL_DATA: vi.fn(),
	USER_ALLOCATION_HISTORY: vi.fn()
};

/** What the governance state's multicall answers */
function stateResults(epoch: bigint, epochStart = 0n, counted: [bigint, bigint] = [0n, 0n]) {
	return [
		{ status: 'success', result: epoch },
		{ status: 'success', result: epochStart },
		{ status: 'success', result: counted }
	];
}

/** The function each multicall since the last clear called, 'nothing' for one of no calls */
function multicallsAsked(): string[] {
	return mockReadContracts.mock.calls.map(
		([, params]) =>
			(params as { contracts: { functionName: string }[] }).contracts[0]?.functionName ?? 'nothing'
	);
}

// Test addresses
const INITIATIVE_1 = '0x1111111111111111111111111111111111111111' as `0x${string}`;
const INITIATIVE_2 = '0x2222222222222222222222222222222222222222' as `0x${string}`;
const USER_ADDRESS = '0xUserAddress1234567890abcdef1234567890abcd' as `0x${string}`;
const OTHER_USER_ADDRESS = '0xOtherUser1234567890abcdef1234567890abcd' as `0x${string}`;

type Governance = (typeof import('#lib/state/governance/governance.svelte.js'))['governance'];

// A test puts the state object in the state it needs by reading, as the app does:
// a wallet connects, and a page shows the state object's fields, which is what reads
// them

// The stops of what a test showed, ended after it, and the state objects shown
const stops: (() => void)[] = [];
const shownState = new WeakSet<object>();

/** The wallet connects as `account`, switches to it, or (undefined) is not connected */
async function connect(account: `0x${string}` | undefined) {
	const { wallet } = await import('#lib/state/account/wallet.svelte.js');
	const { flushSync } = await import('svelte');
	wallet.address = account;
	flushSync();
}

/** A page shows everything the state object holds from now on, as the vote page does */
async function showAll(governance: Governance) {
	if (shownState.has(governance)) return false;
	shownState.add(governance);
	const { show } = await import('#lib/web3state/testing.svelte.js');
	stops.push(
		show(() => [
			governance.initiatives,
			governance.initiativeStates,
			governance.initiativeVoteTotals,
			governance.initiativeBribes,
			governance.governanceState,
			governance.userState,
			governance.totalStake
		])
	);
	return true;
}

/** A page shows a share of all staked LQTY from now on, as the account page does: that reads the total */
async function showTotalStake(governance: Governance) {
	const { show } = await import('#lib/web3state/testing.svelte.js');
	stops.push(show(() => governance.totalStake));
}

/**
 * Reads everything, as `account` sees it (no wallet by default): the first
 * time by a page coming to show it, after that by `refresh()`, as a Retry or
 * a new epoch does
 */
async function readAll(governance: Governance, account?: `0x${string}`) {
	await connect(account);
	if (!(await showAll(governance))) governance.refresh();
}

/** Reads `account`'s stake and votes: by a page coming to show them, or again by the alert's Retry */
async function readUser(governance: Governance, account: `0x${string}`) {
	await connect(account);
	if (!(await showAll(governance))) governance.refreshUserState();
}

/** Lists these initiatives through the governance API, by a refresh; a `token` makes one a bribe initiative */
async function listInitiatives(
	governance: Governance,
	initiatives: { address: `0x${string}`; token?: `0x${string}`; bribe?: boolean }[]
) {
	mockGovernanceUrl = 'https://governance.example.com';
	// The API lists them from now on: a Retry and a new epoch ask it again
	const listed = Object.fromEntries(
		initiatives.map(({ address, token, bribe = token !== undefined }) => [
			address,
			{ isBribeInitiative: bribe, bribeToken: token }
		])
	);
	mockFetch.mockImplementation(async (url: string) => ({
		ok: true,
		json: () =>
			Promise.resolve(
				url.endsWith('/initiatives.json') ? listed : url.includes('/allocation/') ? [] : {}
			)
	}));
	await readAll(governance);
	await settled();
	expect(governance.initiatives.map((i) => i.address)).toEqual(initiatives.map((i) => i.address));
}

/** Has the contract report this epoch from now on, begun at 0 with no votes counted, and reads it */
async function loadEpoch(governance: Governance, epoch = 5n) {
	multicalls.epoch.mockResolvedValue(stateResults(epoch));
	governance.refreshState();
	await settled();
	expect(governance.governanceState?.epoch).toBe(epoch);
}

/** Reads USER_ADDRESS's stake as [unallocatedLQTY, unallocatedOffset, allocatedLQTY, allocatedOffset], with no allocations */
async function loadStake(
	governance: Governance,
	stake: [bigint, bigint, bigint, bigint],
	account = USER_ADDRESS
) {
	mockReadContract.mockResolvedValueOnce(stake);
	await readUser(governance, account);
	await settled();
	expect(governance.userState?.stakedLQTY).toBe(stake[0] + stake[2]);
}

describe('governance', () => {
	beforeEach(async () => {
		vi.clearAllMocks();
		mockKnownInitiativesUrl = '';
		mockGovernanceUrl = '';
		vi.resetModules();

		// Nothing on the chain but epoch 1, nothing in the subgraph, nothing in the API
		for (const read of Object.values(multicalls)) read.mockReset().mockResolvedValue([]);
		multicalls.epoch.mockResolvedValue(stateResults(1n));
		mockReadContracts
			.mockReset()
			.mockImplementation(
				async (
					_config: unknown,
					{ contracts }: { contracts: { functionName: keyof typeof multicalls }[] }
				) => {
					const name = contracts[0]?.functionName;
					return name === undefined ? [] : multicalls[name](contracts);
				}
			);
		mockReadContract.mockReset().mockResolvedValue([0n, 0n, 0n, 0n]);
		subgraph.GOVERNANCE_INITIATIVES_REGISTERED.mockReset().mockResolvedValue({
			governanceInitiatives: []
		});
		subgraph.GOVERNANCE_GLOBAL_DATA.mockReset().mockResolvedValue({
			governanceInitiatives: [],
			governanceVotingPower: null
		});
		subgraph.USER_ALLOCATION_HISTORY.mockReset().mockResolvedValue({ governanceAllocations: [] });
		mockGraphqlRequest
			.mockReset()
			.mockImplementation((query: keyof typeof subgraph, variables: unknown) =>
				subgraph[query](variables)
			);
		mockFetch.mockReset().mockImplementation(async (url: string) => ({
			ok: true,
			json: () => Promise.resolve(url.includes('/allocation/') ? [] : {})
		}));
	});

	afterEach(() => {
		stops.splice(0).forEach((stop) => stop());
		mockKnownInitiativesUrl = '';
		mockGovernanceUrl = '';
	});

	describe('initialization', () => {
		it('starts with empty state', async () => {
			const { governance } = await import('#lib/state/governance/governance.svelte.js');

			expect(governance.initiatives).toEqual([]);
			expect(governance.initiativeStates).toEqual({});
			expect(governance.initiativeVoteTotals).toEqual({});
			expect(governance.initiativeBribes).toEqual({});
			expect(governance.governanceState).toBe(null);
			expect(governance.userState).toBe(null);
		});

		it('has correct loading states initially', async () => {
			const { governance } = await import('#lib/state/governance/governance.svelte.js');

			expect(governance.initiativesLoading).toBe(false);
		});

		it('has no errors initially', async () => {
			const { governance } = await import('#lib/state/governance/governance.svelte.js');

			expect(governance.initiativesError).toBe(null);
			expect(governance.statesError).toBe(null);
			expect(governance.userStateError).toBe(null);
		});
	});

	describe('the initiatives', () => {
		// The list had no guard: a slow fetch for the previous account landed
		// over the current one's, with the wrong voted-on initiatives listed
		it("ignores the previous account's fetch that lands after the current one's", async () => {
			const { governance } = await import('#lib/state/governance/governance.svelte.js');

			let releaseFirst!: (value: unknown) => void;
			subgraph.GOVERNANCE_INITIATIVES_REGISTERED.mockReturnValueOnce(
				new Promise((resolve) => (releaseFirst = resolve))
			).mockResolvedValueOnce({ governanceInitiatives: [{ id: INITIATIVE_2, registered: true }] });
			multicalls.bribeToken.mockResolvedValue([
				{ status: 'failure', error: new Error('not a bribe initiative') }
			]);

			await readAll(governance, USER_ADDRESS);
			await readAll(governance, OTHER_USER_ADDRESS);
			await settled();
			releaseFirst({ governanceInitiatives: [{ id: INITIATIVE_1, registered: true }] });
			await settled();

			expect(governance.initiatives.map((i) => i.address)).toEqual([INITIATIVE_2]);
			expect(governance.initiativesLoading).toBe(false);
		});

		it('combines registered and known initiatives', async () => {
			mockGovernanceUrl = 'https://governance.example.com';
			mockKnownInitiativesUrl = 'https://known.example.com';
			const { governance } = await import('#lib/state/governance/governance.svelte.js');

			// Mock fetchRegisteredInitiatives
			mockFetch.mockResolvedValueOnce({
				ok: true,
				json: () =>
					Promise.resolve({
						[INITIATIVE_1]: { isBribeInitiative: false },
						[INITIATIVE_2]: { isBribeInitiative: true, bribeToken: '0xToken' }
					})
			});

			// Mock fetchKnownInitiatives
			mockFetch.mockResolvedValueOnce({
				ok: true,
				json: () =>
					Promise.resolve({
						[INITIATIVE_1]: { name: 'Known Initiative 1', group: 'Core' }
					})
			});

			// checkBribeInitiatives shares the first request

			await readAll(governance);
			await settled();

			expect(governance.initiatives).toHaveLength(2);

			const init1 = governance.initiatives.find((i) => i.address === INITIATIVE_1);
			expect(init1?.name).toBe('Known Initiative 1');
			expect(init1?.group).toBe('Core');
			expect(init1?.isBribeInitiative).toBe(false);

			const init2 = governance.initiatives.find((i) => i.address === INITIATIVE_2);
			expect(init2?.name).toBe('Unknown Initiative');
			expect(init2?.isBribeInitiative).toBe(true);
		});

		it('sets loading state during fetch', async () => {
			mockGovernanceUrl = '';
			const { governance } = await import('#lib/state/governance/governance.svelte.js');

			let resolveRequest: (value: unknown) => void;
			const promise = new Promise((resolve) => {
				resolveRequest = resolve;
			});
			subgraph.GOVERNANCE_INITIATIVES_REGISTERED.mockReturnValueOnce(promise);

			await readAll(governance);
			expect(governance.initiativesLoading).toBe(true);

			resolveRequest!({ governanceInitiatives: [] });
			await settled();

			expect(governance.initiativesLoading).toBe(false);
		});

		// The error alert on the vote page was wired to initiativesError, which
		// nothing could set: a failed fetch looked like a page with no initiatives
		it('says so when every source fails', async () => {
			mockGovernanceUrl = '';
			const { governance } = await import('#lib/state/governance/governance.svelte.js');

			// The registered query, then the id-only fallback
			subgraph.GOVERNANCE_INITIATIVES_REGISTERED.mockRejectedValueOnce(new Error('Fetch failed'));
			subgraph.GOVERNANCE_GLOBAL_DATA.mockRejectedValue(new Error('Fetch failed'));

			await readAll(governance);
			await settled();

			expect(governance.initiatives).toEqual([]);
			expect(governance.initiativesLoading).toBe(false);
			expect(governance.initiativesError?.message).toBe('Fetch failed');
		});

		it('keeps the last list when a later fetch fails, and clears the error once one succeeds', async () => {
			mockGovernanceUrl = '';
			const { governance } = await import('#lib/state/governance/governance.svelte.js');
			subgraph.GOVERNANCE_INITIATIVES_REGISTERED.mockResolvedValueOnce({
				governanceInitiatives: [{ id: INITIATIVE_1, registered: true }]
			});
			multicalls.bribeToken.mockResolvedValueOnce([{ status: 'failure' }]);
			await readAll(governance);
			await settled();
			expect(governance.initiatives).toHaveLength(1);

			subgraph.GOVERNANCE_INITIATIVES_REGISTERED.mockRejectedValue(new Error('Fetch failed'));
			subgraph.GOVERNANCE_GLOBAL_DATA.mockRejectedValue(new Error('Fetch failed'));
			await readAll(governance);
			await settled();

			expect(governance.initiatives).toHaveLength(1);
			expect(governance.initiativesError?.message).toBe('Fetch failed');

			subgraph.GOVERNANCE_INITIATIVES_REGISTERED.mockReset().mockResolvedValueOnce({
				governanceInitiatives: [{ id: INITIATIVE_1, registered: true }]
			});
			multicalls.bribeToken.mockResolvedValueOnce([{ status: 'failure' }]);
			await readAll(governance);
			await settled();

			expect(governance.initiativesError).toBe(null);
		});

		// Without the voted-on set an unregistered initiative with the user's
		// votes would be hidden, and the votes could not be cleared
		it('says so when the account’s voting history can’t be read', async () => {
			mockGovernanceUrl = '';
			const { governance } = await import('#lib/state/governance/governance.svelte.js');
			subgraph.USER_ALLOCATION_HISTORY.mockRejectedValue(new Error('history down'));
			subgraph.GOVERNANCE_INITIATIVES_REGISTERED.mockResolvedValue({
				governanceInitiatives: [{ id: INITIATIVE_1, registered: true }]
			});

			await readAll(governance, USER_ADDRESS);
			await settled();

			expect(governance.initiatives).toEqual([]);
			expect(governance.initiativesError?.message).toBe('history down');
		});

		it('hides unregistered initiatives from the visible list', async () => {
			mockGovernanceUrl = '';
			const { governance } = await import('#lib/state/governance/governance.svelte.js');

			subgraph.GOVERNANCE_INITIATIVES_REGISTERED.mockResolvedValueOnce({
				governanceInitiatives: [
					{ id: INITIATIVE_1, registered: true },
					{ id: INITIATIVE_2, registered: false }
				]
			});
			// checkBribeInitiatives multicall for the single visible initiative
			multicalls.bribeToken.mockResolvedValueOnce([{ status: 'failure' }]);

			await readAll(governance);
			await settled();

			expect(governance.initiatives).toHaveLength(1);
			expect(governance.initiatives[0]?.address).toBe(INITIATIVE_1);
			expect(governance.initiatives[0]?.registered).toBe(true);
		});

		it('keeps an unregistered initiative visible when the user has voted on it', async () => {
			mockGovernanceUrl = '';
			const { governance } = await import('#lib/state/governance/governance.svelte.js');

			subgraph.GOVERNANCE_INITIATIVES_REGISTERED.mockResolvedValue({
				governanceInitiatives: [
					{ id: INITIATIVE_1, registered: true },
					{ id: INITIATIVE_2, registered: false }
				]
			});
			subgraph.USER_ALLOCATION_HISTORY.mockResolvedValue({
				governanceAllocations: [
					{
						epoch: 1,
						initiative: { id: INITIATIVE_2.toLowerCase() },
						voteLQTY: '100',
						vetoLQTY: '0',
						voteOffset: '0',
						vetoOffset: '0'
					}
				]
			});
			// checkBribeInitiatives multicall for the two visible initiatives
			multicalls.bribeToken.mockResolvedValueOnce([{ status: 'failure' }, { status: 'failure' }]);

			await readAll(governance, USER_ADDRESS);
			await settled();

			expect(governance.initiatives).toHaveLength(2);
			const unregistered = governance.initiatives.find((i) => i.address === INITIATIVE_2);
			expect(unregistered?.registered).toBe(false);
		});
	});

	describe('the governance state', () => {
		it('fetches and parses governance state from contract', async () => {
			const { governance } = await import('#lib/state/governance/governance.svelte.js');

			const now = BigInt(Math.floor(Date.now() / 1000));
			const epochStart = now - 100000n; // 100k seconds into epoch

			multicalls.epoch.mockResolvedValueOnce([
				{ status: 'success', result: 5n }, // epoch
				{ status: 'success', result: epochStart }, // epochStart
				{ status: 'success', result: [1000n * 10n ** 18n, 500n * 10n ** 18n] } // globalState [countedVoteLQTY, countedVoteOffset]
			]);

			governance.refreshState();
			await settled();

			expect(governance.governanceState).not.toBe(null);
			expect(governance.governanceState?.epoch).toBe(5n);
			expect(governance.governanceState?.countedVoteLQTY).toBe(1000n * 10n ** 18n);
			expect(governance.governanceState?.countedVoteOffset).toBe(500n * 10n ** 18n);
			expect(governance.governanceState?.epochEnd).toBe(epochStart + 604800n);
			expect(governance.period).toBe('voting'); // 100000 < 518400 (cutoff)
		});

		// A hidden tab ticked once a second for nothing
		it('stands still while the tab is hidden, and catches up when it shows again', async () => {
			vi.useFakeTimers();
			let hidden = false;
			Object.defineProperty(document, 'hidden', { configurable: true, get: () => hidden });
			try {
				const { governance } = await import('#lib/state/governance/governance.svelte.js');
				const stop = governance.startClock();
				const started = governance.nowSec;

				hidden = true;
				vi.advanceTimersByTime(BLOCK_TIME_MS);
				expect(governance.nowSec).toBe(started);

				hidden = false;
				document.dispatchEvent(new Event('visibilitychange'));
				expect(governance.nowSec).toBe(started + BLOCK_TIME_MS / 1000);
				stop();
			} finally {
				Reflect.deleteProperty(document, 'hidden');
				vi.useRealTimers();
			}
		});

		// The period was read once per fetch, so a page left open across day 6
		// kept voting open and the cutoff guard off
		it('turns to the cutoff when the clock crosses day 6, without a refetch', async () => {
			vi.useFakeTimers();
			try {
				const { governance } = await import('#lib/state/governance/governance.svelte.js');
				const now = Math.floor(Date.now() / 1000);
				// 10 s before the cutoff
				const epochStart = BigInt(now) - 518400n + 10n;
				multicalls.epoch.mockResolvedValueOnce(stateResults(5n, epochStart));
				governance.refreshState();
				await settled();
				const stop = governance.startClock();
				expect(governance.period).toBe('voting');

				// Once a block, as the chain's time moves
				vi.advanceTimersByTime(BLOCK_TIME_MS - 1);
				expect(governance.period).toBe('voting');
				vi.advanceTimersByTime(1);

				expect(governance.period).toBe('cutoff');
				expect(mockReadContracts).toHaveBeenCalledTimes(1);
				stop();
			} finally {
				vi.useRealTimers();
			}
		});

		// A read for no initiative is a multicall of no calls
		it('asks the chain for no states or vote totals while no initiative is listed', async () => {
			const { governance } = await import('#lib/state/governance/governance.svelte.js');
			multicalls.epoch.mockResolvedValue(stateResults(5n));

			await readAll(governance);
			await settled();

			expect(governance.initiatives).toEqual([]);
			expect(governance.governanceState?.epoch).toBe(5n);
			expect(multicallsAsked().filter((name) => name !== 'epoch')).toEqual([]);
		});

		// The vote page's timer asked for this from an effect, so only that page
		// saw a new epoch, and the panel then told the state object to read the rest
		describe('a new epoch', () => {
			const WEEK = 604_800n;
			const nowSec = () => BigInt(Math.floor(Date.now() / 1000));

			beforeEach(() => vi.useFakeTimers());
			afterEach(() => vi.useRealTimers());

			/** The epoch ends in 6 s, and a page shows the state and the initiatives' states */
			async function shownNearTheEnd() {
				const { governance } = await import('#lib/state/governance/governance.svelte.js');
				const start = nowSec() - WEEK + 6n;
				multicalls.epoch.mockResolvedValue(stateResults(5n, start));
				await listInitiatives(governance, [{ address: INITIATIVE_1 }]);
				stops.push(governance.startClock());
				expect(governance.governanceState?.epoch).toBe(5n);
				mockReadContracts.mockClear();
				return { governance, start };
			}

			const epochReads = () => multicallsAsked().filter((name) => name === 'epoch').length;

			/** Counts each time the rest is told to read again, as after a transaction that changes the stake */
			async function toldToReadAgain() {
				const { onInvalidate } = await import('#lib/web3state/invalidation.js');
				const told = vi.fn();
				stops.push(onInvalidate('stake', told));
				return told;
			}

			it('reads the state once a block while a page shows it, whatever the clock says', async () => {
				const { governance } = await shownNearTheEnd();
				stops.splice(-1)[0]!();

				await vi.advanceTimersByTimeAsync(3 * BLOCK_TIME_MS);
				expect(governance.nowSec).toBeLessThan(Number(governance.governanceState!.epochEnd));
				expect(epochReads()).toBe(3);
				// And the initiatives' states with it: others' votes move them
				expect(multicallsAsked().filter((name) => name === 'getInitiativeState')).toHaveLength(3);
			});

			// The subgraph's and the API's: read as a page comes to show them
			it('reads the initiatives and all staked LQTY once, however many blocks pass', async () => {
				await shownNearTheEnd();
				const listFetches = () =>
					mockFetch.mock.calls.filter(([url]) => String(url).endsWith('/initiatives.json')).length;
				const [listed, totals] = [listFetches(), subgraph.GOVERNANCE_GLOBAL_DATA.mock.calls.length];
				expect(listed).toBeGreaterThan(0);
				expect(totals).toBeGreaterThan(0);

				await vi.advanceTimersByTimeAsync(3 * BLOCK_TIME_MS);

				expect(listFetches()).toBe(listed);
				expect(subgraph.GOVERNANCE_GLOBAL_DATA.mock.calls.length).toBe(totals);
			});

			// The subgraph's and the API's: for a transaction that changes the stake
			it('reads the initiatives and all staked LQTY again after a transaction that changes the stake, and after no other', async () => {
				await shownNearTheEnd();
				const { invalidate } = await import('#lib/web3state/invalidation.js');
				const listFetches = () =>
					mockFetch.mock.calls.filter(([url]) => String(url).endsWith('/initiatives.json')).length;
				const [listed, totals] = [listFetches(), subgraph.GOVERNANCE_GLOBAL_DATA.mock.calls.length];

				await invalidate(['loans', 'balances', 'earn']);
				await settled();
				// What the chain holds is read again after any transaction
				expect(multicallsAsked()).toContain('epoch');
				expect(listFetches()).toBe(listed);
				expect(subgraph.GOVERNANCE_GLOBAL_DATA.mock.calls.length).toBe(totals);

				await invalidate(['stake']);
				await settled();
				expect(listFetches()).toBeGreaterThan(listed);
				expect(subgraph.GOVERNANCE_GLOBAL_DATA.mock.calls.length).toBeGreaterThan(totals);
			});

			it('tells nothing to read again while the chain answers with the same epoch', async () => {
				const { governance } = await shownNearTheEnd();
				const told = await toldToReadAgain();

				// The clock is past the end, and the chain is not yet
				await vi.advanceTimersByTimeAsync(2 * BLOCK_TIME_MS);

				expect(epochReads()).toBe(2);
				expect(governance.governanceState?.epoch).toBe(5n);
				expect(told).not.toHaveBeenCalled();
			});

			it('reads the rest again when the chain answers with the next epoch, once', async () => {
				const { governance, start } = await shownNearTheEnd();
				await vi.advanceTimersByTimeAsync(BLOCK_TIME_MS);
				const told = await toldToReadAgain();

				multicalls.epoch.mockResolvedValue(stateResults(6n, start + WEEK));
				multicalls.getInitiativeState.mockResolvedValue([
					{ status: 'success', result: [3, 4n, 1000n] }
				]);
				await vi.advanceTimersByTimeAsync(BLOCK_TIME_MS);

				expect(governance.governanceState?.epoch).toBe(6n);
				expect(governance.initiativeStates[INITIATIVE_1]?.status).toBe('claimable');
				// What the subgraph and the API hold is read again as after a transaction
				expect(told).toHaveBeenCalledTimes(1);

				// The epoch is told once: the blocks after it read the chain alone
				await vi.advanceTimersByTimeAsync(3 * BLOCK_TIME_MS);
				expect(governance.governanceState?.epoch).toBe(6n);
				expect(told).toHaveBeenCalledTimes(1);
			});
		});

		// readContracts allows failure by default, so a failed read comes back
		// as a failure entry, never a rejection. The old test mocked a
		// rejection and passed while the state object turned the failure into epoch
		// 0 in the voting period, which switched the cutoff guard off.
		it('reports a failed read instead of reading it as zero', async () => {
			const { governance } = await import('#lib/state/governance/governance.svelte.js');

			multicalls.epoch.mockResolvedValueOnce([
				{ status: 'failure', error: new Error('429 Too Many Requests') },
				{ status: 'success', result: 1700000000n },
				{ status: 'success', result: [0n, 0n] }
			]);

			governance.refreshState();
			await settled();

			expect(governance.governanceState).toBeNull();
			expect(governance.statesError?.message).toBe('Failed to read governance state');
		});

		it('keeps the last good state when a later read fails', async () => {
			const { governance } = await import('#lib/state/governance/governance.svelte.js');

			multicalls.epoch.mockResolvedValueOnce(stateResults(5n, 1700000000n, [7n, 3n]));
			governance.refreshState();
			await settled();

			multicalls.epoch.mockResolvedValueOnce([
				{ status: 'success', result: 6n },
				{ status: 'success', result: 1700604800n },
				{ status: 'failure', error: new Error('timeout') }
			]);
			governance.refreshState();
			await settled();

			expect(governance.governanceState?.epoch).toBe(5n);
			expect(governance.governanceState?.countedVoteLQTY).toBe(7n);
			expect(governance.statesError).toBeInstanceOf(Error);
		});
	});

	describe('the initiatives’ states', () => {
		it('fetches states for all initiatives', async () => {
			const { governance } = await import('#lib/state/governance/governance.svelte.js');

			multicalls.getInitiativeState.mockResolvedValueOnce([
				{ status: 'success', result: [3, 4n, 1000n * 10n ** 18n] }, // claimable
				{ status: 'success', result: [1, 0n, 0n] } // warmup
			]);

			await listInitiatives(governance, [{ address: INITIATIVE_1 }, { address: INITIATIVE_2 }]);

			expect(governance.initiativeStates[INITIATIVE_1]).toEqual({
				address: INITIATIVE_1,
				status: 'claimable',
				lastEpochClaim: 4n,
				claimableAmount: 1000n * 10n ** 18n
			});
			expect(governance.initiativeStates[INITIATIVE_2]).toEqual({
				address: INITIATIVE_2,
				status: 'warmup',
				lastEpochClaim: 0n,
				claimableAmount: 0n
			});
		});

		it('shows the states of the list it was last asked for, not an earlier one’s', async () => {
			const { governance } = await import('#lib/state/governance/governance.svelte.js');
			subgraph.GOVERNANCE_INITIATIVES_REGISTERED.mockResolvedValueOnce({
				governanceInitiatives: [{ id: INITIATIVE_1, registered: true }]
			}).mockResolvedValueOnce({
				governanceInitiatives: [
					{ id: INITIATIVE_1, registered: true },
					{ id: INITIATIVE_2, registered: true }
				]
			});
			let releaseFirst!: (value: unknown) => void;
			multicalls.getInitiativeState
				.mockReturnValueOnce(new Promise((resolve) => (releaseFirst = resolve)))
				.mockResolvedValueOnce([
					{ status: 'success', result: [1, 0n, 0n] },
					{ status: 'success', result: [3, 4n, 7n] }
				]);

			// The first refresh waits on the states of the one initiative it listed
			await readAll(governance);
			await settled();
			await readAll(governance);
			await settled();
			releaseFirst([{ status: 'success', result: [2, 0n, 0n] }]);
			await settled();

			expect(Object.keys(governance.initiativeStates)).toEqual([INITIATIVE_1, INITIATIVE_2]);
			expect(governance.initiativeStates[INITIATIVE_1]?.status).toBe('warmup');
		});

		it('handles empty initiatives array', async () => {
			const { governance } = await import('#lib/state/governance/governance.svelte.js');

			await listInitiatives(governance, []);

			// Not even a multicall of no calls
			expect(multicallsAsked()).not.toContain('getInitiativeState');
			expect(multicallsAsked()).not.toContain('nothing');
		});

		it('handles partial failures', async () => {
			const { governance } = await import('#lib/state/governance/governance.svelte.js');

			multicalls.getInitiativeState.mockResolvedValueOnce([
				{ status: 'success', result: [3, 4n, 1000n] },
				{ status: 'failure', error: new Error('Failed') }
			]);

			await listInitiatives(governance, [{ address: INITIATIVE_1 }, { address: INITIATIVE_2 }]);

			expect(governance.initiativeStates[INITIATIVE_1]).toBeDefined();
			expect(governance.initiativeStates[INITIATIVE_2]).toBeUndefined();
		});
	});

	describe('the current epoch’s bribes', () => {
		const WAD = 10n ** 18n;
		const TOKEN_1 = '0xAAAAaaaaAAAAaaaaAAAAaaaaAAAAaaaaAAAAaaaa' as `0x${string}`;
		const TOKEN_2 = '0xBBBBbbbbBBBBbbbbBBBBbbbbBBBBbbbbBBBBbbbb' as `0x${string}`;
		const bribeInitiative = (address: `0x${string}`, token?: `0x${string}`) => ({
			address,
			token,
			bribe: true
		});

		// The listed initiatives, in an epoch, and one that is not a bribe initiative
		async function governanceWith(initiatives: ReturnType<typeof bribeInitiative>[]) {
			const { governance } = await import('#lib/state/governance/governance.svelte.js');
			await loadEpoch(governance, 7n);
			await listInitiatives(governance, [...initiatives, { address: INITIATIVE_2 }]);
			return governance;
		}

		it("reads each bribe initiative's bribe for the epoch, with its token's symbol", async () => {
			const governance = await governanceWith([
				bribeInitiative(INITIATIVE_1, TOKEN_1),
				bribeInitiative('0x3333333333333333333333333333333333333333', TOKEN_2)
			]);
			multicalls.bribeByEpoch.mockClear().mockResolvedValueOnce([
				{ status: 'success', result: [5n * WAD, 40n * WAD, 7n] },
				{ status: 'success', result: [1n * WAD, 2n * WAD, 7n] }
			]);
			multicalls.symbol.mockResolvedValueOnce([
				{ status: 'success', result: 'WETH' },
				{ status: 'success', result: 'USDC' }
			]);

			await readAll(governance);
			await settled();

			const bribeCall = multicalls.bribeByEpoch.mock.calls[0]![0];
			expect(
				bribeCall.map((c: { functionName: string; args: unknown[] }) => [c.functionName, c.args])
			).toEqual([
				['bribeByEpoch', [7n]],
				['bribeByEpoch', [7n]]
			]);
			expect(governance.initiativeBribes).toEqual({
				[INITIATIVE_1]: {
					address: INITIATIVE_1,
					boldAmount: 5n * WAD,
					tokenAmount: 40n * WAD,
					tokenAddress: TOKEN_1,
					tokenSymbol: 'WETH'
				},
				'0x3333333333333333333333333333333333333333': {
					address: '0x3333333333333333333333333333333333333333',
					boldAmount: 1n * WAD,
					tokenAmount: 2n * WAD,
					tokenAddress: TOKEN_2,
					tokenSymbol: 'USDC'
				}
			});
		});

		it('calls a token whose symbol cannot be read Unknown, and a bribe with no token has none', async () => {
			const governance = await governanceWith([
				bribeInitiative(INITIATIVE_1, TOKEN_1),
				bribeInitiative('0x3333333333333333333333333333333333333333')
			]);
			multicalls.bribeByEpoch.mockResolvedValueOnce([
				{ status: 'success', result: [5n * WAD, 40n * WAD, 7n] },
				{ status: 'success', result: [3n * WAD, 0n, 7n] }
			]);
			multicalls.symbol.mockResolvedValueOnce([
				{ status: 'failure', error: new Error('no symbol()') }
			]);

			await readAll(governance);
			await settled();

			expect(governance.initiativeBribes[INITIATIVE_1]?.tokenSymbol).toBe('Unknown');
			const tokenless = governance.initiativeBribes['0x3333333333333333333333333333333333333333'];
			expect(tokenless?.boldAmount).toBe(3n * WAD);
			expect(tokenless?.tokenAddress).toBeUndefined();
			expect(tokenless?.tokenSymbol).toBeUndefined();
		});

		it('leaves out an initiative whose bribe could not be read', async () => {
			const governance = await governanceWith([
				bribeInitiative(INITIATIVE_1),
				bribeInitiative('0x3333333333333333333333333333333333333333')
			]);
			multicalls.bribeByEpoch.mockResolvedValueOnce([
				{ status: 'failure', error: new Error('reverted') },
				{ status: 'success', result: [3n * WAD, 0n, 7n] }
			]);

			await readAll(governance);
			await settled();

			expect(Object.keys(governance.initiativeBribes)).toEqual([
				'0x3333333333333333333333333333333333333333'
			]);
		});

		it('reads nothing, and reports nothing, without a bribe initiative', async () => {
			const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
			const governance = await governanceWith([]);
			mockReadContracts.mockClear();

			await readAll(governance);
			await settled();

			// No bribe is read, not even with a multicall of no calls
			expect(multicallsAsked()).not.toContain('bribeByEpoch');
			expect(multicallsAsked()).not.toContain('nothing');
			expect(consoleError).not.toHaveBeenCalled();
			consoleError.mockRestore();
		});

		it('reads nothing, and reports nothing, without an epoch', async () => {
			const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
			const { governance } = await import('#lib/state/governance/governance.svelte.js');
			multicalls.epoch.mockResolvedValue([
				{ status: 'failure', error: new Error('429 Too Many Requests') },
				{ status: 'success', result: 1700000000n },
				{ status: 'success', result: [0n, 0n] }
			]);

			await listInitiatives(governance, [
				bribeInitiative(INITIATIVE_1, '0xAAAAaaaaAAAAaaaaAAAAaaaaAAAAaaaaAAAAaaaa')
			]);

			expect(governance.governanceState).toBeNull();
			expect(multicallsAsked()).not.toContain('bribeByEpoch');
			expect(multicallsAsked()).not.toContain('symbol');
			expect(multicallsAsked()).not.toContain('nothing');
			// The epoch's failure is the refresh's one report: none of the bribes
			expect(consoleError.mock.calls.map(([message]) => message)).toEqual([
				'Failed to fetch governance state:'
			]);
			consoleError.mockRestore();
		});

		// A failed read of the epoch leaves the one held standing, and the
		// refresh goes on with it
		it('reads the bribes for the epoch held when the epoch can’t be read again', async () => {
			const governance = await governanceWith([bribeInitiative(INITIATIVE_1)]);
			multicalls.epoch.mockResolvedValue([
				{ status: 'failure', error: new Error('429 Too Many Requests') },
				{ status: 'success', result: 1700000000n },
				{ status: 'success', result: [0n, 0n] }
			]);
			multicalls.bribeByEpoch
				.mockClear()
				.mockResolvedValueOnce([{ status: 'success', result: [5n * WAD, 0n, 7n] }]);

			await readAll(governance);
			await settled();

			expect(governance.statesError?.message).toBe('Failed to read governance state');
			expect(governance.governanceState?.epoch).toBe(7n);
			expect(multicalls.bribeByEpoch).toHaveBeenCalledTimes(1);
			const bribeCall = multicalls.bribeByEpoch.mock.calls[0]![0];
			expect(bribeCall.map((c: { args: unknown[] }) => c.args)).toEqual([[7n]]);
			expect(governance.initiativeBribes[INITIATIVE_1]?.boldAmount).toBe(5n * WAD);
		});

		it('keeps the bribes it had when a read throws', async () => {
			const governance = await governanceWith([bribeInitiative(INITIATIVE_1)]);
			multicalls.bribeByEpoch.mockResolvedValueOnce([
				{ status: 'success', result: [5n * WAD, 0n, 7n] }
			]);
			await readAll(governance);
			await settled();
			const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
			multicalls.bribeByEpoch.mockRejectedValueOnce(new Error('rpc down'));

			await readAll(governance);
			await settled();

			expect(governance.initiativeBribes[INITIATIVE_1]?.boldAmount).toBe(5n * WAD);
			expect(consoleError).toHaveBeenCalledWith(
				'Failed to fetch current epoch bribes:',
				expect.any(Error)
			);
			consoleError.mockRestore();
		});
	});

	describe('the initiatives’ vote totals', () => {
		it('fetches vote totals for all initiatives', async () => {
			const { governance } = await import('#lib/state/governance/governance.svelte.js');

			multicalls.initiativeStates.mockResolvedValueOnce([
				{ status: 'success', result: [1000n, 500n, 200n, 100n, 0n] },
				{ status: 'success', result: [2000n, 1000n, 0n, 0n, 0n] }
			]);

			await listInitiatives(governance, [{ address: INITIATIVE_1 }, { address: INITIATIVE_2 }]);

			expect(governance.initiativeVoteTotals[INITIATIVE_1]).toEqual({
				address: INITIATIVE_1,
				voteLQTY: 1000n,
				voteOffset: 500n,
				vetoLQTY: 200n,
				vetoOffset: 100n
			});
			expect(governance.initiativeVoteTotals[INITIATIVE_2]).toEqual({
				address: INITIATIVE_2,
				voteLQTY: 2000n,
				voteOffset: 1000n,
				vetoLQTY: 0n,
				vetoOffset: 0n
			});
		});

		it('handles empty initiatives array', async () => {
			const { governance } = await import('#lib/state/governance/governance.svelte.js');

			await listInitiatives(governance, []);

			// Not even a multicall of no calls
			expect(multicallsAsked()).not.toContain('initiativeStates');
			expect(multicallsAsked()).not.toContain('nothing');
		});
	});

	describe('refreshUserState', () => {
		it('fetches user governance state', async () => {
			const { governance } = await import('#lib/state/governance/governance.svelte.js');

			await listInitiatives(governance, [{ address: INITIATIVE_1 }, { address: INITIATIVE_2 }]);

			// Mock userStates call
			mockReadContract.mockResolvedValueOnce([
				500n * 10n ** 18n, // unallocatedLQTY
				250n * 10n ** 18n, // unallocatedOffset
				1000n * 10n ** 18n, // allocatedLQTY
				500n * 10n ** 18n // allocatedOffset
			]);

			// Mock allocation calls
			multicalls.lqtyAllocatedByUserToInitiative.mockResolvedValueOnce([
				{ status: 'success', result: [800n, 400n, 0n, 0n] }, // vote allocation to init 1
				{ status: 'success', result: [0n, 0n, 200n, 100n] } // veto allocation to init 2
			]);

			await readUser(governance, USER_ADDRESS);
			await settled();

			expect(governance.userState).not.toBe(null);
			expect(governance.userState?.unallocatedLQTY).toBe(500n * 10n ** 18n);
			expect(governance.userState?.allocatedLQTY).toBe(1000n * 10n ** 18n);
			expect(governance.userState?.stakedLQTY).toBe(1500n * 10n ** 18n); // allocated + unallocated
			expect(governance.userState?.allocations).toHaveLength(2);
		});

		it('filters out zero allocations', async () => {
			const { governance } = await import('#lib/state/governance/governance.svelte.js');

			await listInitiatives(governance, [{ address: INITIATIVE_1 }]);

			mockReadContract.mockResolvedValueOnce([0n, 0n, 0n, 0n]);
			multicalls.lqtyAllocatedByUserToInitiative.mockResolvedValueOnce([
				{ status: 'success', result: [0n, 0n, 0n, 0n] } // no allocation
			]);

			await readUser(governance, USER_ADDRESS);
			await settled();

			expect(governance.userState?.allocations).toHaveLength(0);
		});

		it('handles errors gracefully', async () => {
			const { governance } = await import('#lib/state/governance/governance.svelte.js');

			mockReadContract.mockRejectedValueOnce(new Error('RPC error'));

			await readUser(governance, USER_ADDRESS);
			await settled();

			expect(governance.userStateError).toBeInstanceOf(Error);
		});

		// A failed allocation read was skipped, so the initiative looked
		// unallocated, and a vote sized from that state left it out of the
		// reset list
		it('reports a failed allocation read instead of leaving it out', async () => {
			const { governance } = await import('#lib/state/governance/governance.svelte.js');

			await listInitiatives(governance, [{ address: INITIATIVE_1 }, { address: INITIATIVE_2 }]);
			mockReadContract.mockResolvedValueOnce([0n, 0n, 1000n, 500n]);
			multicalls.lqtyAllocatedByUserToInitiative.mockResolvedValueOnce([
				{ status: 'success', result: [800n, 400n, 0n, 0n] },
				{ status: 'failure', error: new Error('429 Too Many Requests') }
			]);

			await readUser(governance, USER_ADDRESS);
			await settled();

			expect(governance.userState).toBeNull();
			expect(governance.userStateError?.message).toBe('Failed to read vote allocations');
		});

		// The user state was never cleared: after a switch from A to B the
		// stake page showed A's stake until B's arrived (or for good, if B's
		// read failed), and the vote form sized B's votes from A's stake.
		describe('on an account switch', () => {
			const STAKE_A = 900n * 10n ** 18n;
			const STAKE_B = 40n * 10n ** 18n;

			async function loadedFor(account: `0x${string}`, staked: bigint) {
				const { governance } = await import('#lib/state/governance/governance.svelte.js');
				mockReadContract.mockResolvedValueOnce([staked, 0n, 0n, 0n]);
				await readUser(governance, account);
				await settled();
				expect(governance.userState?.stakedLQTY).toBe(staked);
				return governance;
			}

			it("drops the previous account's stake as soon as the new fetch starts", async () => {
				const governance = await loadedFor(USER_ADDRESS, STAKE_A);

				mockReadContract.mockReturnValueOnce(new Promise(() => {}));
				await readUser(governance, OTHER_USER_ADDRESS);

				expect(governance.userState).toBe(null);
			});

			it("never shows the previous account's stake when the new one fails to load", async () => {
				const governance = await loadedFor(USER_ADDRESS, STAKE_A);

				mockReadContract.mockRejectedValueOnce(new Error('RPC error'));
				await readUser(governance, OTHER_USER_ADDRESS);
				await settled();

				expect(governance.userState).toBe(null);
				expect(governance.userStateError).toBeInstanceOf(Error);
			});

			it("ignores the previous account's response when it lands late", async () => {
				const { governance } = await import('#lib/state/governance/governance.svelte.js');
				let resolveA!: (value: unknown) => void;
				mockReadContract.mockReturnValueOnce(new Promise((resolve) => (resolveA = resolve)));
				await readUser(governance, USER_ADDRESS);

				mockReadContract.mockResolvedValueOnce([STAKE_B, 0n, 0n, 0n]);
				await readUser(governance, OTHER_USER_ADDRESS);
				await settled();
				resolveA([STAKE_A, 0n, 0n, 0n]);
				await settled();

				expect(governance.userState?.stakedLQTY).toBe(STAKE_B);
			});

			// A stake from before the failure may no longer be true, and votes are
			// sized from it
			it('shows no stake when the same account’s refresh fails', async () => {
				const governance = await loadedFor(USER_ADDRESS, STAKE_A);

				mockReadContract.mockRejectedValueOnce(new Error('RPC error'));
				await readUser(governance, USER_ADDRESS);
				await settled();

				expect(governance.userState).toBe(null);
				expect(governance.userStateError).toBeInstanceOf(Error);

				mockReadContract.mockReturnValueOnce(new Promise(() => {}));
				await readUser(governance, USER_ADDRESS);
				expect(governance.userState).toBe(null);
			});

			it('keeps the stake on screen while the same account refreshes', async () => {
				const governance = await loadedFor(USER_ADDRESS, STAKE_A);

				mockReadContract.mockReturnValueOnce(new Promise(() => {}));
				await readUser(governance, USER_ADDRESS);

				expect(governance.userState?.stakedLQTY).toBe(STAKE_A);
			});
		});
	});

	describe('derived values', () => {
		// Voting power is lqty * t - offset; with offset = lqty * t0 it is
		// lqty * (t - t0). At NOW, 4,000 LQTY staked 1,000 s ago in all, of which
		// 3,000 has voted, and this user's 100 staked 1,000 s ago.
		const NOW = 1_800_000_000;
		const age = (lqty: bigint) => lqty * BigInt(NOW - 1000);
		const LQTY = 10n ** 18n;
		const userState: [bigint, bigint, bigint, bigint] = [100n * LQTY, age(100n * LQTY), 0n, 0n];

		// Counted votes leave out the 1,000 LQTY that hasn't voted, which
		// gave 100 / 3,000 = 3.33% for a stake of 100 / 4,000 = 2.5%
		it('shares voting power out of all staked LQTY, not just the counted votes', async () => {
			const { governance } = await import('#lib/state/governance/governance.svelte.js');
			subgraph.GOVERNANCE_GLOBAL_DATA.mockResolvedValueOnce({
				governanceInitiatives: [],
				governanceVotingPower: {
					allocatedLQTY: String(3000n * LQTY),
					allocatedOffset: String(age(3000n * LQTY)),
					unallocatedLQTY: String(1000n * LQTY),
					unallocatedOffset: String(age(1000n * LQTY))
				}
			});
			await showTotalStake(governance);
			await settled();
			await loadStake(governance, userState);
			governance.nowSec = NOW;

			expect(governance.userVotingPowerShare).toBe(0.025);
		});

		// The account page shows a stake that is not the connected wallet's
		it('shares out the voting power of a stake it was handed', async () => {
			const { governance } = await import('#lib/state/governance/governance.svelte.js');
			subgraph.GOVERNANCE_GLOBAL_DATA.mockResolvedValueOnce({
				governanceInitiatives: [],
				governanceVotingPower: {
					allocatedLQTY: String(3000n * LQTY),
					allocatedOffset: String(age(3000n * LQTY)),
					unallocatedLQTY: String(1000n * LQTY),
					unallocatedOffset: String(age(1000n * LQTY))
				}
			});
			await showTotalStake(governance);
			await settled();
			await loadStake(governance, userState);
			const handed = governance.userState!;
			await connect(undefined); // the connected wallet has no stake of its own here
			governance.nowSec = NOW;

			expect(governance.userState).toBeNull();
			expect(governance.votingPowerShareOf(handed)).toBe(0.025);
		});

		it('leaves the share of a handed stake unknown until the total loads', async () => {
			const { governance } = await import('#lib/state/governance/governance.svelte.js');
			await loadStake(governance, userState);
			const handed = governance.userState!;
			governance.nowSec = NOW;

			expect(governance.totalStake).toBeNull();
			expect(governance.votingPowerShareOf(handed)).toBeNull();
		});

		it('keeps the last total when the subgraph has none', async () => {
			const { governance } = await import('#lib/state/governance/governance.svelte.js');
			subgraph.GOVERNANCE_GLOBAL_DATA.mockResolvedValueOnce({
				governanceInitiatives: [],
				governanceVotingPower: {
					allocatedLQTY: '3',
					allocatedOffset: '0',
					unallocatedLQTY: '1',
					unallocatedOffset: '0'
				}
			}).mockResolvedValueOnce({
				governanceInitiatives: [],
				governanceVotingPower: null
			});
			await showTotalStake(governance);
			await settled();

			// A refresh reads it again
			governance.refresh();
			await settled();

			expect(subgraph.GOVERNANCE_GLOBAL_DATA).toHaveBeenCalledTimes(2);
			expect(governance.totalStake).toEqual({ lqty: 4n, offset: 0n });
		});

		it('leaves the share unknown until the total stake loads', async () => {
			const { governance } = await import('#lib/state/governance/governance.svelte.js');
			subgraph.GOVERNANCE_GLOBAL_DATA.mockRejectedValueOnce(new Error('subgraph down'));
			await showTotalStake(governance);
			await settled();
			await loadStake(governance, userState);
			governance.nowSec = NOW;

			expect(governance.totalStake).toBeNull();
			expect(governance.userVotingPowerShare).toBeNull();
		});
	});

	// What the unstake form says about the votes, from what the state object holds
	describe('unstakeVoteEffect', () => {
		const LQTY = 10n ** 18n;

		/** 1,000 LQTY, all of it voted for INITIATIVE_1 */
		async function loadVotedStake(governance: Governance) {
			await listInitiatives(governance, [{ address: INITIATIVE_1 }]);
			// From now on: a refresh reads the stake again with the rest
			mockReadContract.mockResolvedValue([0n, 0n, 1000n * LQTY, 0n]);
			multicalls.lqtyAllocatedByUserToInitiative.mockResolvedValue([
				{ status: 'success', result: [1000n * LQTY, 0n, 0n, 0n] }
			]);
			await readUser(governance, USER_ADDRESS);
			await settled();
			expect(governance.userState?.allocations).toHaveLength(1);
		}

		/** Reads the initiatives again, INITIATIVE_1 now in this state */
		async function loadInitiativeState(governance: Governance, status: number) {
			multicalls.getInitiativeState.mockResolvedValueOnce([
				{ status: 'success', result: [status, 0n, 0n] }
			]);
			governance.refresh();
			await settled();
		}

		it('says nothing without a stake, or for an amount the stake cannot pay', async () => {
			const { governance } = await import('#lib/state/governance/governance.svelte.js');
			expect(governance.unstakeVoteEffect(1n)).toBe('none');

			await loadVotedStake(governance);
			expect(governance.unstakeVoteEffect(0n)).toBe('none');
			expect(governance.unstakeVoteEffect(1001n * LQTY)).toBe('none');
		});

		it('reads the initiatives’ states the state object holds', async () => {
			const { governance } = await import('#lib/state/governance/governance.svelte.js');
			await loadVotedStake(governance);

			// No state of theirs is held yet: it could be a reset or a recast
			expect(governance.unstakeVoteEffect(500n * LQTY)).toBe('unknown');

			await loadInitiativeState(governance, 3); // claimable: still open
			expect(governance.unstakeVoteEffect(500n * LQTY)).toBe('recast');
			expect(governance.unstakeVoteEffect(1000n * LQTY)).toBe('reset');

			await loadInitiativeState(governance, 5); // disabled: nothing to cast again on
			expect(governance.unstakeVoteEffect(500n * LQTY)).toBe('reset');
		});
	});

	describe('getInitiativesWithData', () => {
		it('combines initiatives with their states and vote totals', async () => {
			const { governance } = await import('#lib/state/governance/governance.svelte.js');
			multicalls.getInitiativeState.mockResolvedValueOnce([
				{ status: 'success', result: [3, 4n, 1000n] } // claimable
			]);
			multicalls.initiativeStates.mockResolvedValueOnce([
				{ status: 'success', result: [5000n, 2500n, 100n, 50n, 0n] }
			]);
			await listInitiatives(governance, [{ address: INITIATIVE_1 }]);

			const result = governance.getInitiativesWithData();

			expect(result).toHaveLength(1);
			expect(result[0]!.address).toBe(INITIATIVE_1);
			expect(result[0]!.state?.status).toBe('claimable');
			expect(result[0]!.voteTotals?.voteLQTY).toBe(5000n);
		});
	});

	describe('resetUserState', () => {
		it('clears user state', async () => {
			const { governance } = await import('#lib/state/governance/governance.svelte.js');
			await loadStake(governance, [1000n, 500n, 0n, 0n]);

			await connect(undefined);

			expect(governance.userState).toBe(null);
		});

		it('clears the error', async () => {
			const { governance } = await import('#lib/state/governance/governance.svelte.js');
			mockReadContract.mockRejectedValueOnce(new Error('Previous error'));
			await readUser(governance, USER_ADDRESS);
			await settled();
			expect(governance.userStateError?.message).toBe('Previous error');

			await connect(undefined);

			expect(governance.userStateError).toBe(null);
		});

		it('drops the read it cancels, so it never lands', async () => {
			const { governance } = await import('#lib/state/governance/governance.svelte.js');
			let resolveRequest!: (value: unknown) => void;
			mockReadContract.mockReturnValueOnce(new Promise((resolve) => (resolveRequest = resolve)));
			await readUser(governance, USER_ADDRESS);

			await connect(undefined);
			resolveRequest([5n, 0n, 0n, 0n]);
			await settled();

			expect(governance.userState).toBe(null);
		});
	});

	describe('refresh', () => {
		it('fetches all data in correct order', async () => {
			mockGovernanceUrl = 'https://governance.example.com';
			const { governance } = await import('#lib/state/governance/governance.svelte.js');

			// initiatives.json, for both the initiative list and the bribe check
			mockFetch.mockResolvedValueOnce({
				ok: true,
				json: () =>
					Promise.resolve({
						[INITIATIVE_1.toLowerCase()]: { isBribeInitiative: false }
					})
			});

			// An epoch that began a day ago: one long over would be read again for the next
			const epochStart = BigInt(Math.floor(Date.now() / 1000)) - 86_400n;
			multicalls.epoch.mockResolvedValueOnce(stateResults(5n, epochStart, [1000n, 500n]));
			multicalls.getInitiativeState.mockResolvedValueOnce([
				{ status: 'success', result: [3, 4n, 1000n] }
			]);
			multicalls.initiativeStates.mockResolvedValueOnce([
				{ status: 'success', result: [1000n, 500n, 0n, 0n, 0n] }
			]);

			await readAll(governance);
			await settled();

			// Fetched once, for both the list and the bribe check
			expect(mockFetch).toHaveBeenCalledTimes(1);
			expect(governance.initiatives).toHaveLength(1);
			expect(governance.governanceState).not.toBe(null);
			expect(governance.initiativeStates[INITIATIVE_1]).toBeDefined();
		});

		// A failed read of the list leaves the one shown standing, and the
		// refresh goes on with it
		it('reads the states, votes and bribes of the initiatives shown when the list can’t be read again', async () => {
			const { governance } = await import('#lib/state/governance/governance.svelte.js');
			subgraph.GOVERNANCE_INITIATIVES_REGISTERED.mockResolvedValueOnce({
				governanceInitiatives: [{ id: INITIATIVE_1, registered: true }]
			});
			multicalls.bribeToken.mockResolvedValueOnce([
				{ status: 'success', result: '0xAAAAaaaaAAAAaaaaAAAAaaaaAAAAaaaaAAAAaaaa' }
			]);
			await readAll(governance);
			await settled();
			expect(governance.initiatives.map((i) => i.isBribeInitiative)).toEqual([true]);

			subgraph.GOVERNANCE_INITIATIVES_REGISTERED.mockRejectedValue(new Error('Fetch failed'));
			subgraph.GOVERNANCE_GLOBAL_DATA.mockRejectedValue(new Error('Fetch failed'));
			multicalls.getInitiativeState.mockResolvedValueOnce([
				{ status: 'success', result: [3, 4n, 1000n] }
			]);
			multicalls.initiativeStates.mockResolvedValueOnce([
				{ status: 'success', result: [1000n, 500n, 0n, 0n, 0n] }
			]);
			multicalls.bribeByEpoch.mockResolvedValueOnce([{ status: 'success', result: [5n, 0n, 1n] }]);
			await readAll(governance);
			await settled();

			expect(governance.initiativesError?.message).toBe('Fetch failed');
			expect(governance.initiatives.map((i) => i.address)).toEqual([INITIATIVE_1]);
			expect(governance.initiativeStates[INITIATIVE_1]?.status).toBe('claimable');
			expect(governance.initiativeVoteTotals[INITIATIVE_1]?.voteLQTY).toBe(1000n);
			expect(governance.initiativeBribes[INITIATIVE_1]?.boldAmount).toBe(5n);
		});

		// The stake is read for the account in its key: A's read, however slow
		// the reads before it, lands under A's key and is never shown for B.
		it('a slow earlier refresh reads nothing more and fetches no user state after a newer one', async () => {
			const { governance } = await import('#lib/state/governance/governance.svelte.js');
			subgraph.GOVERNANCE_INITIATIVES_REGISTERED.mockResolvedValue({
				governanceInitiatives: [{ id: INITIATIVE_1, registered: true }]
			});

			// Hold the first refresh inside its opening round of requests: the
			// initiatives as its account sees them
			let release: () => void = () => {};
			const gate = new Promise<void>((resolve) => (release = resolve));
			subgraph.USER_ALLOCATION_HISTORY.mockImplementation(async ({ user }: { user: string }) => {
				if (user === OTHER_USER_ADDRESS.toLowerCase()) await gate;
				return { governanceAllocations: [] };
			});

			await readAll(governance, OTHER_USER_ADDRESS);
			await readAll(governance, USER_ADDRESS);
			await settled();

			release();
			await settled();

			expect(multicalls.getInitiativeState).toHaveBeenCalledTimes(1);
			expect(mockReadContract).toHaveBeenCalledTimes(1);
			expect(mockReadContract).toHaveBeenCalledWith(
				expect.anything(),
				expect.objectContaining({ functionName: 'userStates', args: [USER_ADDRESS] })
			);
		});

		// The stake is asked about the initiatives listed, so it waits for the
		// list: one that lands once the wallet has gone starts no read of a stake
		it('reads no stake for an account that disconnected while the initiatives were read', async () => {
			const { governance } = await import('#lib/state/governance/governance.svelte.js');

			let release: () => void = () => {};
			const gate = new Promise<void>((resolve) => (release = resolve));
			subgraph.GOVERNANCE_INITIATIVES_REGISTERED.mockImplementation(async () => {
				await gate;
				return { governanceInitiatives: [] };
			});

			await readAll(governance, USER_ADDRESS);
			await connect(undefined); // e.g. wallet disconnected
			release();
			await settled();

			expect(mockReadContract).not.toHaveBeenCalled();
			expect(governance.userState).toBeNull();
		});

		it('fetches user state when account provided', async () => {
			mockGovernanceUrl = 'https://governance.example.com';
			const { governance } = await import('#lib/state/governance/governance.svelte.js');

			// Minimal mocks to get through refresh
			mockFetch.mockResolvedValue({
				ok: true,
				json: () => Promise.resolve({})
			});
			mockReadContract.mockResolvedValueOnce([0n, 0n, 0n, 0n]);

			await readAll(governance, USER_ADDRESS);
			await settled();

			expect(mockReadContract).toHaveBeenCalled();
		});
	});

	describe('invalidation', () => {
		it('reads everything again for the connected account, while a page shows it', async () => {
			const { governance } = await import('#lib/state/governance/governance.svelte.js');
			const { invalidate } = await import('#lib/web3state/invalidation.js');
			await readAll(governance, USER_ADDRESS);
			await settled();
			mockReadContracts.mockClear();
			mockReadContract.mockClear();
			subgraph.USER_ALLOCATION_HISTORY.mockClear();

			await invalidate(['stake']);

			// The epoch, the initiatives as the account sees them, and its stake,
			// all read by the time the invalidation resolves
			expect(multicallsAsked()).toContain('epoch');
			expect(subgraph.USER_ALLOCATION_HISTORY).toHaveBeenCalledWith({
				user: USER_ADDRESS.toLowerCase()
			});
			expect(mockReadContract).toHaveBeenCalledWith(
				expect.anything(),
				expect.objectContaining({ functionName: 'userStates', args: [USER_ADDRESS] })
			);
		});

		it('reads nothing while no page shows governance', async () => {
			await import('#lib/state/governance/governance.svelte.js');
			const { wallet } = await import('#lib/state/account/wallet.svelte.js');
			const { invalidate } = await import('#lib/web3state/invalidation.js');
			wallet.address = USER_ADDRESS;

			await invalidate(['stake']);
			await settled();

			expect(mockReadContracts).not.toHaveBeenCalled();
			expect(mockReadContract).not.toHaveBeenCalled();
			expect(mockGraphqlRequest).not.toHaveBeenCalled();
			expect(mockFetch).not.toHaveBeenCalled();
		});
	});
});

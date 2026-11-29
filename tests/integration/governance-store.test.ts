import { describe, it, expect, beforeEach, vi, afterEach } from 'vitest';
import { BLOCK_TIME_MS } from '#lib/utils/timing.js';

// Mock wagmi
const mockReadContract = vi.fn();
const mockReadContracts = vi.fn();

vi.mock('@wagmi/core', () => ({
	readContract: (...args: unknown[]) => mockReadContract(...args),
	readContracts: (...args: unknown[]) => mockReadContracts(...args)
}));

// Mock web3 module
vi.mock('#lib/internals/web3/index.js', () => ({
	CHAIN_CONFIG: { id: 1, name: 'Ethereum' },
	wagmiConfig: {},
	getProtocolContract: vi.fn(() => ({
		abi: [],
		address: '0xGovernanceContract'
	}))
}));

// Mock env with controllable URLs
let mockKnownInitiativesUrl = '';
let mockGovernanceUrl = '';

vi.mock('#lib/internals/web3/env.js', () => ({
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

// Test addresses
const INITIATIVE_1 = '0x1111111111111111111111111111111111111111' as `0x${string}`;
const INITIATIVE_2 = '0x2222222222222222222222222222222222222222' as `0x${string}`;
const USER_ADDRESS = '0xUserAddress1234567890abcdef1234567890abcd' as `0x${string}`;
const OTHER_USER_ADDRESS = '0xOtherUser1234567890abcdef1234567890abcd' as `0x${string}`;

type GovernanceStore = (typeof import('#lib/stores/account/governance.svelte.js'))['governance'];

// A test puts the store in the state it needs by reading, as the app does: a
// field assigned by hand would outlive resetUserState and hide a store that
// kept it

/** Lists these initiatives through the governance API; a `token` makes one a bribe initiative */
async function listInitiatives(
	governance: GovernanceStore,
	initiatives: { address: `0x${string}`; token?: `0x${string}`; bribe?: boolean }[]
) {
	mockGovernanceUrl = 'https://governance.example.com';
	mockFetch.mockResolvedValueOnce({
		ok: true,
		json: () =>
			Promise.resolve(
				Object.fromEntries(
					initiatives.map(({ address, token, bribe = token !== undefined }) => [
						address,
						{ isBribeInitiative: bribe, bribeToken: token }
					])
				)
			)
	});
	await governance.fetchInitiatives();
	expect(governance.initiatives.map((i) => i.address)).toEqual(initiatives.map((i) => i.address));
}

/** Reads the epoch the contract reports, starting at 0 with no votes counted */
async function loadEpoch(governance: GovernanceStore, epoch = 5n) {
	mockReadContracts.mockResolvedValueOnce([
		{ status: 'success', result: epoch },
		{ status: 'success', result: 0n },
		{ status: 'success', result: [0n, 0n] }
	]);
	await governance.fetchGovernanceState();
	expect(governance.governanceState?.epoch).toBe(epoch);
}

/** Reads USER_ADDRESS's stake as [unallocatedLQTY, unallocatedOffset, allocatedLQTY, allocatedOffset], with no allocations */
async function loadStake(
	governance: GovernanceStore,
	stake: [bigint, bigint, bigint, bigint],
	account = USER_ADDRESS
) {
	mockReadContract.mockResolvedValueOnce(stake);
	// Votes are read on the initiatives listed, and on none when there are none
	if (governance.initiatives.length > 0) mockReadContracts.mockResolvedValueOnce([]);
	await governance.fetchUserState(account);
	expect(governance.userState?.stakedLQTY).toBe(stake[0] + stake[2]);
}

describe('GovernanceStore Integration', () => {
	beforeEach(async () => {
		vi.clearAllMocks();
		mockKnownInitiativesUrl = '';
		mockGovernanceUrl = '';
		vi.resetModules();
	});

	afterEach(() => {
		mockKnownInitiativesUrl = '';
		mockGovernanceUrl = '';
	});

	describe('initialization', () => {
		it('starts with empty state', async () => {
			const { governance } = await import('#lib/stores/account/governance.svelte.js');

			expect(governance.initiatives).toEqual([]);
			expect(governance.initiativeStates).toEqual({});
			expect(governance.initiativeVoteTotals).toEqual({});
			expect(governance.initiativeBribes).toEqual({});
			expect(governance.governanceState).toBe(null);
			expect(governance.userState).toBe(null);
		});

		it('has correct loading states initially', async () => {
			const { governance } = await import('#lib/stores/account/governance.svelte.js');

			expect(governance.initiativesLoading).toBe(false);
		});

		it('has no errors initially', async () => {
			const { governance } = await import('#lib/stores/account/governance.svelte.js');

			expect(governance.initiativesError).toBe(null);
			expect(governance.statesError).toBe(null);
			expect(governance.userStateError).toBe(null);
		});
	});

	describe('fetchInitiatives', () => {
		// The list had no guard: a slow fetch for the previous account landed
		// over the current one's, with the wrong voted-on initiatives listed
		it("ignores the previous account's fetch that lands after the current one's", async () => {
			const { governance } = await import('#lib/stores/account/governance.svelte.js');

			let releaseFirst!: (value: unknown) => void;
			mockGraphqlRequest.mockImplementation(async (query: unknown) => {
				if (String(query).includes('USER_ALLOCATION_HISTORY')) return { governanceAllocations: [] };
				return mockGraphqlRequest.mock.calls.length === 1
					? new Promise((resolve) => (releaseFirst = resolve))
					: { governanceInitiatives: [{ id: INITIATIVE_2, registered: true }] };
			});
			mockReadContracts.mockResolvedValue([
				{ status: 'failure', error: new Error('not a bribe initiative') }
			]);

			const first = governance.fetchInitiatives(USER_ADDRESS);
			await governance.fetchInitiatives(OTHER_USER_ADDRESS);
			releaseFirst({ governanceInitiatives: [{ id: INITIATIVE_1, registered: true }] });
			await first;

			expect(governance.initiatives.map((i) => i.address)).toEqual([INITIATIVE_2]);
			expect(governance.initiativesLoading).toBe(false);
		});

		it('combines registered and known initiatives', async () => {
			mockGovernanceUrl = 'https://governance.example.com';
			mockKnownInitiativesUrl = 'https://known.example.com';
			const { governance } = await import('#lib/stores/account/governance.svelte.js');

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

			await governance.fetchInitiatives();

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
			const { governance } = await import('#lib/stores/account/governance.svelte.js');

			let resolveRequest: (value: unknown) => void;
			const promise = new Promise((resolve) => {
				resolveRequest = resolve;
			});
			mockGraphqlRequest.mockReturnValueOnce(promise);

			const fetchPromise = governance.fetchInitiatives();
			expect(governance.initiativesLoading).toBe(true);

			resolveRequest!({ governanceInitiatives: [] });
			await fetchPromise;

			expect(governance.initiativesLoading).toBe(false);
		});

		// The error alert on the vote page was wired to initiativesError, which
		// nothing could set: a failed fetch looked like a page with no initiatives
		it('says so when every source fails', async () => {
			mockGovernanceUrl = '';
			const { governance } = await import('#lib/stores/account/governance.svelte.js');

			// The registered query, then the id-only fallback
			mockGraphqlRequest.mockRejectedValueOnce(new Error('Fetch failed'));
			mockGraphqlRequest.mockRejectedValueOnce(new Error('Fetch failed'));

			await governance.fetchInitiatives();

			expect(governance.initiatives).toEqual([]);
			expect(governance.initiativesLoading).toBe(false);
			expect(governance.initiativesError?.message).toBe('Fetch failed');
		});

		it('keeps the last list when a later fetch fails, and clears the error once one succeeds', async () => {
			mockGovernanceUrl = '';
			const { governance } = await import('#lib/stores/account/governance.svelte.js');
			mockGraphqlRequest.mockResolvedValueOnce({
				governanceInitiatives: [{ id: INITIATIVE_1, registered: true }]
			});
			mockReadContracts.mockResolvedValueOnce([{ status: 'failure' }]);
			await governance.fetchInitiatives();
			expect(governance.initiatives).toHaveLength(1);

			mockGraphqlRequest.mockRejectedValue(new Error('Fetch failed'));
			await governance.fetchInitiatives();

			expect(governance.initiatives).toHaveLength(1);
			expect(governance.initiativesError?.message).toBe('Fetch failed');

			mockGraphqlRequest.mockReset();
			mockGraphqlRequest.mockResolvedValueOnce({
				governanceInitiatives: [{ id: INITIATIVE_1, registered: true }]
			});
			mockReadContracts.mockResolvedValueOnce([{ status: 'failure' }]);
			await governance.fetchInitiatives();

			expect(governance.initiativesError).toBe(null);
		});

		// Without the voted-on set an unregistered initiative with the user's
		// votes would be hidden, and the votes could not be cleared
		it('says so when the account’s voting history can’t be read', async () => {
			mockGovernanceUrl = '';
			const { governance } = await import('#lib/stores/account/governance.svelte.js');
			mockGraphqlRequest.mockImplementation(async (query: unknown) => {
				if (String(query).includes('USER_ALLOCATION_HISTORY')) throw new Error('history down');
				return { governanceInitiatives: [{ id: INITIATIVE_1, registered: true }] };
			});

			await governance.fetchInitiatives(USER_ADDRESS);

			expect(governance.initiatives).toEqual([]);
			expect(governance.initiativesError?.message).toBe('history down');
		});

		it('hides unregistered initiatives from the visible list', async () => {
			mockGovernanceUrl = '';
			const { governance } = await import('#lib/stores/account/governance.svelte.js');

			mockGraphqlRequest.mockResolvedValueOnce({
				governanceInitiatives: [
					{ id: INITIATIVE_1, registered: true },
					{ id: INITIATIVE_2, registered: false }
				]
			});
			// checkBribeInitiatives multicall for the single visible initiative
			mockReadContracts.mockResolvedValueOnce([{ status: 'failure' }]);

			await governance.fetchInitiatives();

			expect(governance.initiatives).toHaveLength(1);
			expect(governance.initiatives[0]?.address).toBe(INITIATIVE_1);
			expect(governance.initiatives[0]?.registered).toBe(true);
		});

		it('keeps an unregistered initiative visible when the user has voted on it', async () => {
			mockGovernanceUrl = '';
			const { governance } = await import('#lib/stores/account/governance.svelte.js');

			mockGraphqlRequest.mockImplementation(async (query: unknown) => {
				const q = String(query);
				if (q.includes('GOVERNANCE_INITIATIVES_REGISTERED')) {
					return {
						governanceInitiatives: [
							{ id: INITIATIVE_1, registered: true },
							{ id: INITIATIVE_2, registered: false }
						]
					};
				}
				if (q.includes('USER_ALLOCATION_HISTORY')) {
					return {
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
					};
				}
				throw new Error(`unexpected query: ${q}`);
			});
			// checkBribeInitiatives multicall for the two visible initiatives
			mockReadContracts.mockResolvedValueOnce([{ status: 'failure' }, { status: 'failure' }]);

			await governance.fetchInitiatives(USER_ADDRESS);

			expect(governance.initiatives).toHaveLength(2);
			const unregistered = governance.initiatives.find((i) => i.address === INITIATIVE_2);
			expect(unregistered?.registered).toBe(false);
		});
	});

	describe('fetchGovernanceState', () => {
		it('fetches and parses governance state from contract', async () => {
			const { governance } = await import('#lib/stores/account/governance.svelte.js');

			const now = BigInt(Math.floor(Date.now() / 1000));
			const epochStart = now - 100000n; // 100k seconds into epoch

			mockReadContracts.mockResolvedValueOnce([
				{ status: 'success', result: 5n }, // epoch
				{ status: 'success', result: epochStart }, // epochStart
				{ status: 'success', result: [1000n * 10n ** 18n, 500n * 10n ** 18n] } // globalState [countedVoteLQTY, countedVoteOffset]
			]);

			await governance.fetchGovernanceState();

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
				const { governance } = await import('#lib/stores/account/governance.svelte.js');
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
				const { governance } = await import('#lib/stores/account/governance.svelte.js');
				const now = Math.floor(Date.now() / 1000);
				// 10 s before the cutoff
				const epochStart = BigInt(now) - 518400n + 10n;
				mockReadContracts.mockResolvedValueOnce([
					{ status: 'success', result: 5n },
					{ status: 'success', result: epochStart },
					{ status: 'success', result: [0n, 0n] }
				]);
				await governance.fetchGovernanceState();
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

		// readContracts allows failure by default, so a failed read comes back
		// as a failure entry, never a rejection. The old test mocked a
		// rejection and passed while the store turned the failure into epoch
		// 0 in the voting period, which switched the cutoff guard off.
		it('reports a failed read instead of reading it as zero', async () => {
			const { governance } = await import('#lib/stores/account/governance.svelte.js');

			mockReadContracts.mockResolvedValueOnce([
				{ status: 'failure', error: new Error('429 Too Many Requests') },
				{ status: 'success', result: 1700000000n },
				{ status: 'success', result: [0n, 0n] }
			]);

			await governance.fetchGovernanceState();

			expect(governance.governanceState).toBeNull();
			expect(governance.statesError?.message).toBe('Failed to read governance state');
		});

		it('keeps the last good state when a later read fails', async () => {
			const { governance } = await import('#lib/stores/account/governance.svelte.js');

			mockReadContracts.mockResolvedValueOnce([
				{ status: 'success', result: 5n },
				{ status: 'success', result: 1700000000n },
				{ status: 'success', result: [7n, 3n] }
			]);
			await governance.fetchGovernanceState();

			mockReadContracts.mockResolvedValueOnce([
				{ status: 'success', result: 6n },
				{ status: 'success', result: 1700604800n },
				{ status: 'failure', error: new Error('timeout') }
			]);
			await governance.fetchGovernanceState();

			expect(governance.governanceState?.epoch).toBe(5n);
			expect(governance.governanceState?.countedVoteLQTY).toBe(7n);
			expect(governance.statesError).toBeInstanceOf(Error);
		});
	});

	describe('fetchInitiativeStates', () => {
		it('fetches states for all initiatives', async () => {
			const { governance } = await import('#lib/stores/account/governance.svelte.js');

			mockReadContracts.mockResolvedValueOnce([
				{ status: 'success', result: [3, 4n, 1000n * 10n ** 18n] }, // claimable
				{ status: 'success', result: [1, 0n, 0n] } // warmup
			]);

			await governance.fetchInitiativeStates([INITIATIVE_1, INITIATIVE_2]);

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
			const { governance } = await import('#lib/stores/account/governance.svelte.js');
			let releaseFirst!: (value: unknown) => void;
			mockReadContracts
				.mockReturnValueOnce(new Promise((resolve) => (releaseFirst = resolve)))
				.mockResolvedValueOnce([
					{ status: 'success', result: [1, 0n, 0n] },
					{ status: 'success', result: [3, 4n, 7n] }
				]);

			const first = governance.fetchInitiativeStates([INITIATIVE_1]);
			await governance.fetchInitiativeStates([INITIATIVE_1, INITIATIVE_2]);
			releaseFirst([{ status: 'success', result: [2, 0n, 0n] }]);
			await first;

			expect(Object.keys(governance.initiativeStates)).toEqual([INITIATIVE_1, INITIATIVE_2]);
			expect(governance.initiativeStates[INITIATIVE_1]?.status).toBe('warmup');
		});

		it('handles empty initiatives array', async () => {
			const { governance } = await import('#lib/stores/account/governance.svelte.js');

			await governance.fetchInitiativeStates([]);

			expect(mockReadContracts).not.toHaveBeenCalled();
		});

		it('handles partial failures', async () => {
			const { governance } = await import('#lib/stores/account/governance.svelte.js');

			mockReadContracts.mockResolvedValueOnce([
				{ status: 'success', result: [3, 4n, 1000n] },
				{ status: 'failure', error: new Error('Failed') }
			]);

			await governance.fetchInitiativeStates([INITIATIVE_1, INITIATIVE_2]);

			expect(governance.initiativeStates[INITIATIVE_1]).toBeDefined();
			expect(governance.initiativeStates[INITIATIVE_2]).toBeUndefined();
		});
	});

	describe('fetchCurrentEpochBribes', () => {
		const WAD = 10n ** 18n;
		const TOKEN_1 = '0xAAAAaaaaAAAAaaaaAAAAaaaaAAAAaaaaAAAAaaaa' as `0x${string}`;
		const TOKEN_2 = '0xBBBBbbbbBBBBbbbbBBBBbbbbBBBBbbbbBBBBbbbb' as `0x${string}`;
		const bribeInitiative = (address: `0x${string}`, token?: `0x${string}`) => ({
			address,
			token,
			bribe: true
		});

		// The listed initiatives, in an epoch, and one that is not a bribe initiative
		async function storeWith(initiatives: ReturnType<typeof bribeInitiative>[]) {
			const { governance } = await import('#lib/stores/account/governance.svelte.js');
			await loadEpoch(governance, 7n);
			await listInitiatives(governance, [...initiatives, { address: INITIATIVE_2 }]);
			return governance;
		}

		it("reads each bribe initiative's bribe for the epoch, with its token's symbol", async () => {
			const governance = await storeWith([
				bribeInitiative(INITIATIVE_1, TOKEN_1),
				bribeInitiative('0x3333333333333333333333333333333333333333', TOKEN_2)
			]);
			mockReadContracts.mockClear();
			mockReadContracts
				.mockResolvedValueOnce([
					{ status: 'success', result: [5n * WAD, 40n * WAD, 7n] },
					{ status: 'success', result: [1n * WAD, 2n * WAD, 7n] }
				])
				.mockResolvedValueOnce([
					{ status: 'success', result: 'WETH' },
					{ status: 'success', result: 'USDC' }
				]);

			await governance.fetchCurrentEpochBribes();

			const bribeCall = mockReadContracts.mock.calls[0]![1].contracts;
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
			const governance = await storeWith([
				bribeInitiative(INITIATIVE_1, TOKEN_1),
				bribeInitiative('0x3333333333333333333333333333333333333333')
			]);
			mockReadContracts
				.mockResolvedValueOnce([
					{ status: 'success', result: [5n * WAD, 40n * WAD, 7n] },
					{ status: 'success', result: [3n * WAD, 0n, 7n] }
				])
				.mockResolvedValueOnce([{ status: 'failure', error: new Error('no symbol()') }]);

			await governance.fetchCurrentEpochBribes();

			expect(governance.initiativeBribes[INITIATIVE_1]?.tokenSymbol).toBe('Unknown');
			const tokenless = governance.initiativeBribes['0x3333333333333333333333333333333333333333'];
			expect(tokenless?.boldAmount).toBe(3n * WAD);
			expect(tokenless?.tokenAddress).toBeUndefined();
			expect(tokenless?.tokenSymbol).toBeUndefined();
		});

		it('leaves out an initiative whose bribe could not be read', async () => {
			const governance = await storeWith([
				bribeInitiative(INITIATIVE_1),
				bribeInitiative('0x3333333333333333333333333333333333333333')
			]);
			mockReadContracts.mockResolvedValueOnce([
				{ status: 'failure', error: new Error('reverted') },
				{ status: 'success', result: [3n * WAD, 0n, 7n] }
			]);

			await governance.fetchCurrentEpochBribes();

			expect(Object.keys(governance.initiativeBribes)).toEqual([
				'0x3333333333333333333333333333333333333333'
			]);
		});

		it('reads nothing, and reports nothing, without a bribe initiative', async () => {
			const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
			const governance = await storeWith([]);
			mockReadContracts.mockClear();

			await governance.fetchCurrentEpochBribes();

			expect(mockReadContracts).not.toHaveBeenCalled();
			expect(consoleError).not.toHaveBeenCalled();
			consoleError.mockRestore();
		});

		it('reads nothing, and reports nothing, without an epoch', async () => {
			const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
			const { governance } = await import('#lib/stores/account/governance.svelte.js');
			await listInitiatives(governance, [
				bribeInitiative(INITIATIVE_1, '0xAAAAaaaaAAAAaaaaAAAAaaaaAAAAaaaaAAAAaaaa')
			]);

			await governance.fetchCurrentEpochBribes();

			expect(mockReadContracts).not.toHaveBeenCalled();
			expect(consoleError).not.toHaveBeenCalled();
			consoleError.mockRestore();
		});

		it('keeps the bribes it had when a read throws', async () => {
			const governance = await storeWith([bribeInitiative(INITIATIVE_1)]);
			mockReadContracts.mockResolvedValueOnce([{ status: 'success', result: [5n * WAD, 0n, 7n] }]);
			await governance.fetchCurrentEpochBribes();
			const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
			mockReadContracts.mockRejectedValueOnce(new Error('rpc down'));

			await governance.fetchCurrentEpochBribes();

			expect(governance.initiativeBribes[INITIATIVE_1]?.boldAmount).toBe(5n * WAD);
			expect(consoleError).toHaveBeenCalledWith(
				'Failed to fetch current epoch bribes:',
				expect.any(Error)
			);
			consoleError.mockRestore();
		});
	});

	describe('fetchInitiativeVoteTotals', () => {
		it('fetches vote totals for all initiatives', async () => {
			const { governance } = await import('#lib/stores/account/governance.svelte.js');

			mockReadContracts.mockResolvedValueOnce([
				{ status: 'success', result: [1000n, 500n, 200n, 100n, 0n] },
				{ status: 'success', result: [2000n, 1000n, 0n, 0n, 0n] }
			]);

			await governance.fetchInitiativeVoteTotals([INITIATIVE_1, INITIATIVE_2]);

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
			const { governance } = await import('#lib/stores/account/governance.svelte.js');

			await governance.fetchInitiativeVoteTotals([]);

			expect(mockReadContracts).not.toHaveBeenCalled();
		});
	});

	describe('fetchUserState', () => {
		it('fetches user governance state', async () => {
			const { governance } = await import('#lib/stores/account/governance.svelte.js');

			await listInitiatives(governance, [{ address: INITIATIVE_1 }, { address: INITIATIVE_2 }]);

			// Mock userStates call
			mockReadContract.mockResolvedValueOnce([
				500n * 10n ** 18n, // unallocatedLQTY
				250n * 10n ** 18n, // unallocatedOffset
				1000n * 10n ** 18n, // allocatedLQTY
				500n * 10n ** 18n // allocatedOffset
			]);

			// Mock allocation calls
			mockReadContracts.mockResolvedValueOnce([
				{ status: 'success', result: [800n, 400n, 0n, 0n] }, // vote allocation to init 1
				{ status: 'success', result: [0n, 0n, 200n, 100n] } // veto allocation to init 2
			]);

			await governance.fetchUserState(USER_ADDRESS);

			expect(governance.userState).not.toBe(null);
			expect(governance.userState?.unallocatedLQTY).toBe(500n * 10n ** 18n);
			expect(governance.userState?.allocatedLQTY).toBe(1000n * 10n ** 18n);
			expect(governance.userState?.stakedLQTY).toBe(1500n * 10n ** 18n); // allocated + unallocated
			expect(governance.userState?.allocations).toHaveLength(2);
		});

		it('filters out zero allocations', async () => {
			const { governance } = await import('#lib/stores/account/governance.svelte.js');

			await listInitiatives(governance, [{ address: INITIATIVE_1 }]);

			mockReadContract.mockResolvedValueOnce([0n, 0n, 0n, 0n]);
			mockReadContracts.mockResolvedValueOnce([
				{ status: 'success', result: [0n, 0n, 0n, 0n] } // no allocation
			]);

			await governance.fetchUserState(USER_ADDRESS);

			expect(governance.userState?.allocations).toHaveLength(0);
		});

		it('handles errors gracefully', async () => {
			const { governance } = await import('#lib/stores/account/governance.svelte.js');

			mockReadContract.mockRejectedValueOnce(new Error('RPC error'));

			await governance.fetchUserState(USER_ADDRESS);

			expect(governance.userStateError).toBeInstanceOf(Error);
		});

		// A failed allocation read was skipped, so the initiative looked
		// unallocated, and a vote sized from that state left it out of the
		// reset list
		it('reports a failed allocation read instead of leaving it out', async () => {
			const { governance } = await import('#lib/stores/account/governance.svelte.js');

			await listInitiatives(governance, [{ address: INITIATIVE_1 }, { address: INITIATIVE_2 }]);
			mockReadContract.mockResolvedValueOnce([0n, 0n, 1000n, 500n]);
			mockReadContracts.mockResolvedValueOnce([
				{ status: 'success', result: [800n, 400n, 0n, 0n] },
				{ status: 'failure', error: new Error('429 Too Many Requests') }
			]);

			await governance.fetchUserState(USER_ADDRESS);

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
				const { governance } = await import('#lib/stores/account/governance.svelte.js');
				mockReadContract.mockResolvedValueOnce([staked, 0n, 0n, 0n]);
				await governance.fetchUserState(account);
				expect(governance.userState?.stakedLQTY).toBe(staked);
				return governance;
			}

			it("drops the previous account's stake as soon as the new fetch starts", async () => {
				const governance = await loadedFor(USER_ADDRESS, STAKE_A);

				mockReadContract.mockReturnValueOnce(new Promise(() => {}));
				void governance.fetchUserState(OTHER_USER_ADDRESS);

				expect(governance.userState).toBe(null);
			});

			it("never shows the previous account's stake when the new one fails to load", async () => {
				const governance = await loadedFor(USER_ADDRESS, STAKE_A);

				mockReadContract.mockRejectedValueOnce(new Error('RPC error'));
				await governance.fetchUserState(OTHER_USER_ADDRESS);

				expect(governance.userState).toBe(null);
				expect(governance.userStateError).toBeInstanceOf(Error);
			});

			it("ignores the previous account's response when it lands late", async () => {
				const { governance } = await import('#lib/stores/account/governance.svelte.js');
				let resolveA!: (value: unknown) => void;
				mockReadContract.mockReturnValueOnce(new Promise((resolve) => (resolveA = resolve)));
				const fetchA = governance.fetchUserState(USER_ADDRESS);

				mockReadContract.mockResolvedValueOnce([STAKE_B, 0n, 0n, 0n]);
				mockReadContracts.mockResolvedValue([]);
				await governance.fetchUserState(OTHER_USER_ADDRESS);
				resolveA([STAKE_A, 0n, 0n, 0n]);
				await fetchA;

				expect(governance.userState?.stakedLQTY).toBe(STAKE_B);
			});

			// A stake from before the failure may no longer be true, and votes are
			// sized from it
			it('shows no stake when the same account’s refresh fails', async () => {
				const governance = await loadedFor(USER_ADDRESS, STAKE_A);

				mockReadContract.mockRejectedValueOnce(new Error('RPC error'));
				await governance.fetchUserState(USER_ADDRESS);

				expect(governance.userState).toBe(null);
				expect(governance.userStateError).toBeInstanceOf(Error);

				mockReadContract.mockReturnValueOnce(new Promise(() => {}));
				void governance.fetchUserState(USER_ADDRESS);
				expect(governance.userState).toBe(null);
			});

			it('keeps the stake on screen while the same account refreshes', async () => {
				const governance = await loadedFor(USER_ADDRESS, STAKE_A);

				mockReadContract.mockReturnValueOnce(new Promise(() => {}));
				void governance.fetchUserState(USER_ADDRESS);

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
			const { governance } = await import('#lib/stores/account/governance.svelte.js');
			mockGraphqlRequest.mockResolvedValueOnce({
				governanceInitiatives: [],
				governanceVotingPower: {
					allocatedLQTY: String(3000n * LQTY),
					allocatedOffset: String(age(3000n * LQTY)),
					unallocatedLQTY: String(1000n * LQTY),
					unallocatedOffset: String(age(1000n * LQTY))
				}
			});
			await governance.fetchTotalStake();
			await loadStake(governance, userState);
			governance.nowSec = NOW;

			expect(governance.userVotingPowerShare).toBe(0.025);
		});

		// The account page shows a stake that is not the connected wallet's
		it('shares out the voting power of a stake it was handed', async () => {
			const { governance } = await import('#lib/stores/account/governance.svelte.js');
			mockGraphqlRequest.mockResolvedValueOnce({
				governanceInitiatives: [],
				governanceVotingPower: {
					allocatedLQTY: String(3000n * LQTY),
					allocatedOffset: String(age(3000n * LQTY)),
					unallocatedLQTY: String(1000n * LQTY),
					unallocatedOffset: String(age(1000n * LQTY))
				}
			});
			await governance.fetchTotalStake();
			await loadStake(governance, userState);
			const handed = governance.userState!;
			governance.resetUserState(); // the connected wallet has no stake of its own here
			governance.nowSec = NOW;

			expect(governance.userState).toBeNull();
			expect(governance.votingPowerShareOf(handed)).toBe(0.025);
		});

		it('leaves the share of a handed stake unknown until the total loads', async () => {
			const { governance } = await import('#lib/stores/account/governance.svelte.js');
			await loadStake(governance, userState);
			const handed = governance.userState!;
			governance.nowSec = NOW;

			expect(governance.totalStake).toBeNull();
			expect(governance.votingPowerShareOf(handed)).toBeNull();
		});

		it('keeps the last total when the subgraph has none', async () => {
			const { governance } = await import('#lib/stores/account/governance.svelte.js');
			mockGraphqlRequest.mockResolvedValueOnce({
				governanceInitiatives: [],
				governanceVotingPower: {
					allocatedLQTY: '3',
					allocatedOffset: '0',
					unallocatedLQTY: '1',
					unallocatedOffset: '0'
				}
			});
			await governance.fetchTotalStake();
			mockGraphqlRequest.mockResolvedValueOnce({
				governanceInitiatives: [],
				governanceVotingPower: null
			});

			await governance.fetchTotalStake();

			expect(governance.totalStake).toEqual({ lqty: 4n, offset: 0n });
		});

		it('leaves the share unknown until the total stake loads', async () => {
			const { governance } = await import('#lib/stores/account/governance.svelte.js');
			mockGraphqlRequest.mockRejectedValueOnce(new Error('subgraph down'));
			await governance.fetchTotalStake();
			await loadStake(governance, userState);
			governance.nowSec = NOW;

			expect(governance.totalStake).toBeNull();
			expect(governance.userVotingPowerShare).toBeNull();
		});
	});

	// What the unstake form says about the votes, from what the store holds
	describe('unstakeVoteEffect', () => {
		const LQTY = 10n ** 18n;

		/** 1,000 LQTY, all of it voted for INITIATIVE_1 */
		async function loadVotedStake(governance: GovernanceStore) {
			await listInitiatives(governance, [{ address: INITIATIVE_1 }]);
			mockReadContract.mockResolvedValueOnce([0n, 0n, 1000n * LQTY, 0n]);
			mockReadContracts.mockResolvedValueOnce([
				{ status: 'success', result: [1000n * LQTY, 0n, 0n, 0n] }
			]);
			await governance.fetchUserState(USER_ADDRESS);
			expect(governance.userState?.allocations).toHaveLength(1);
		}

		async function loadInitiativeState(governance: GovernanceStore, status: number) {
			mockReadContracts.mockResolvedValueOnce([{ status: 'success', result: [status, 0n, 0n] }]);
			await governance.fetchInitiativeStates([INITIATIVE_1]);
		}

		it('says nothing without a stake, or for an amount the stake cannot pay', async () => {
			const { governance } = await import('#lib/stores/account/governance.svelte.js');
			expect(governance.unstakeVoteEffect(1n)).toBe('none');

			await loadVotedStake(governance);
			expect(governance.unstakeVoteEffect(0n)).toBe('none');
			expect(governance.unstakeVoteEffect(1001n * LQTY)).toBe('none');
		});

		it('reads the initiatives’ states the store holds', async () => {
			const { governance } = await import('#lib/stores/account/governance.svelte.js');
			await loadVotedStake(governance);

			// Their states aren't read yet: it could be a reset or a recast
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
			const { governance } = await import('#lib/stores/account/governance.svelte.js');
			await listInitiatives(governance, [{ address: INITIATIVE_1 }]);
			mockReadContracts.mockResolvedValueOnce([
				{ status: 'success', result: [3, 4n, 1000n] } // claimable
			]);
			await governance.fetchInitiativeStates([INITIATIVE_1]);
			mockReadContracts.mockResolvedValueOnce([
				{ status: 'success', result: [5000n, 2500n, 100n, 50n, 0n] }
			]);
			await governance.fetchInitiativeVoteTotals([INITIATIVE_1]);

			const result = governance.getInitiativesWithData();

			expect(result).toHaveLength(1);
			expect(result[0]!.address).toBe(INITIATIVE_1);
			expect(result[0]!.state?.status).toBe('claimable');
			expect(result[0]!.voteTotals?.voteLQTY).toBe(5000n);
		});
	});

	describe('resetUserState', () => {
		it('clears user state', async () => {
			const { governance } = await import('#lib/stores/account/governance.svelte.js');
			await loadStake(governance, [1000n, 500n, 0n, 0n]);

			governance.resetUserState();

			expect(governance.userState).toBe(null);
		});

		it('clears the error', async () => {
			const { governance } = await import('#lib/stores/account/governance.svelte.js');
			mockReadContract.mockRejectedValueOnce(new Error('Previous error'));
			await governance.fetchUserState(USER_ADDRESS);
			expect(governance.userStateError?.message).toBe('Previous error');

			governance.resetUserState();

			expect(governance.userStateError).toBe(null);
		});

		it('drops the read it cancels, so it never lands', async () => {
			const { governance } = await import('#lib/stores/account/governance.svelte.js');
			let resolveRequest!: (value: unknown) => void;
			mockReadContract.mockReturnValueOnce(new Promise((resolve) => (resolveRequest = resolve)));
			const read = governance.fetchUserState(USER_ADDRESS);

			governance.resetUserState();
			resolveRequest([5n, 0n, 0n, 0n]);
			await read;

			expect(governance.userState).toBe(null);
		});
	});

	describe('refresh', () => {
		it('fetches all data in correct order', async () => {
			mockGovernanceUrl = 'https://governance.example.com';
			const { governance } = await import('#lib/stores/account/governance.svelte.js');

			// initiatives.json, for both the initiative list and the bribe check
			mockFetch.mockResolvedValueOnce({
				ok: true,
				json: () =>
					Promise.resolve({
						[INITIATIVE_1.toLowerCase()]: { isBribeInitiative: false }
					})
			});

			// Mock contract reads for governance state
			mockReadContracts
				.mockResolvedValueOnce([
					{ status: 'success', result: 5n },
					{ status: 'success', result: 1700000000n },
					{ status: 'success', result: [1000n, 500n] }
				])
				// fetchInitiativeStates
				.mockResolvedValueOnce([{ status: 'success', result: [3, 4n, 1000n] }])
				// fetchInitiativeVoteTotals
				.mockResolvedValueOnce([{ status: 'success', result: [1000n, 500n, 0n, 0n, 0n] }]);

			await governance.refresh();

			// It was fetched once for the list and again for the bribe check
			expect(mockFetch).toHaveBeenCalledTimes(1);
			expect(governance.initiatives).toHaveLength(1);
			expect(governance.governanceState).not.toBe(null);
			expect(governance.initiativeStates[INITIATIVE_1]).toBeDefined();
		});

		// The inner #userGuard cannot catch this on its own. refresh() awaits
		// several rounds before reaching fetchUserState, so a slow refresh(A)
		// gets there *after* refresh(B) has finished — and takes a fresh
		// #userGuard token precisely because it arrives last, so A's
		// allocations end up displayed for B.
		it('a slow earlier refresh reads nothing more and fetches no user state after a newer one', async () => {
			mockGovernanceUrl = 'https://governance.example.com';
			const { governance } = await import('#lib/stores/account/governance.svelte.js');

			mockFetch.mockResolvedValue({ ok: true, json: () => Promise.resolve({}) });
			mockReadContracts.mockResolvedValue([]);
			mockReadContract.mockResolvedValue([0n, 0n, 0n, 0n]);

			const userStateSpy = vi.spyOn(governance, 'fetchUserState').mockResolvedValue(undefined);
			const statesSpy = vi.spyOn(governance, 'fetchInitiativeStates');

			// Hold the first refresh inside its opening round of requests.
			let release: () => void = () => {};
			const gate = new Promise<void>((resolve) => (release = resolve));
			vi.spyOn(governance, 'fetchGovernanceState').mockImplementationOnce(async () => {
				await gate;
			});

			const slow = governance.refresh(OTHER_USER_ADDRESS);
			const fresh = governance.refresh(USER_ADDRESS);
			await fresh;

			release();
			await slow;

			expect(statesSpy).toHaveBeenCalledTimes(1);
			expect(userStateSpy).toHaveBeenCalledTimes(1);
			expect(userStateSpy).toHaveBeenCalledWith(USER_ADDRESS);
		});

		it('resetUserState invalidates an in-flight refresh', async () => {
			mockGovernanceUrl = 'https://governance.example.com';
			const { governance } = await import('#lib/stores/account/governance.svelte.js');

			mockFetch.mockResolvedValue({ ok: true, json: () => Promise.resolve({}) });
			mockReadContracts.mockResolvedValue([]);
			mockReadContract.mockResolvedValue([0n, 0n, 0n, 0n]);

			const userStateSpy = vi.spyOn(governance, 'fetchUserState').mockResolvedValue(undefined);

			let release: () => void = () => {};
			const gate = new Promise<void>((resolve) => (release = resolve));
			vi.spyOn(governance, 'fetchGovernanceState').mockImplementationOnce(async () => {
				await gate;
			});

			const pending = governance.refresh(USER_ADDRESS);
			governance.resetUserState(); // e.g. wallet disconnected
			release();
			await pending;

			expect(userStateSpy).not.toHaveBeenCalled();
		});

		it('fetches user state when account provided', async () => {
			mockGovernanceUrl = 'https://governance.example.com';
			const { governance } = await import('#lib/stores/account/governance.svelte.js');

			// Minimal mocks to get through refresh
			mockFetch.mockResolvedValue({
				ok: true,
				json: () => Promise.resolve({})
			});
			mockReadContracts.mockResolvedValue([]);
			mockReadContract.mockResolvedValueOnce([0n, 0n, 0n, 0n]);

			await governance.refresh(USER_ADDRESS);

			expect(mockReadContract).toHaveBeenCalled();
		});
	});

	describe('invalidation', () => {
		it('refreshes everything for the connected account once governance has been read', async () => {
			const { governance } = await import('#lib/stores/account/governance.svelte.js');
			const { wallet } = await import('#lib/stores/account/wallet.svelte.js');
			const { invalidate } = await import('#lib/query/invalidation.js');
			await loadEpoch(governance);
			wallet.address = USER_ADDRESS;
			const refresh = vi.spyOn(governance, 'refresh').mockResolvedValue();

			await invalidate(['stake']);

			expect(refresh).toHaveBeenCalledWith(USER_ADDRESS);
		});

		it('reads nothing when governance was never read', async () => {
			const { governance } = await import('#lib/stores/account/governance.svelte.js');
			const { invalidate } = await import('#lib/query/invalidation.js');
			const refresh = vi.spyOn(governance, 'refresh').mockResolvedValue();

			await invalidate(['stake']);

			expect(refresh).not.toHaveBeenCalled();
		});
	});
});

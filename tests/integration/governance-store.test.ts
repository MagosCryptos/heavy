import { describe, it, expect, beforeEach, vi, afterEach } from 'vitest';

// Mock wagmi
const mockReadContract = vi.fn();
const mockReadContracts = vi.fn();

vi.mock('@wagmi/core', () => ({
	readContract: (...args: unknown[]) => mockReadContract(...args),
	readContracts: (...args: unknown[]) => mockReadContracts(...args)
}));

// Mock web3 module
vi.mock('#lib/web3/index.js', () => ({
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

vi.mock('#lib/web3/env.js', () => ({
	get KNOWN_INITIATIVES_URL() {
		return mockKnownInitiativesUrl;
	},
	get LIQUITY_GOVERNANCE_URL() {
		return mockGovernanceUrl;
	}
}));

// Mock graphql client
const mockGraphqlRequest = vi.fn();

vi.mock('#lib/graphql/client.js', () => ({
	graphQuery: (...args: unknown[]) => mockGraphqlRequest(...args)
}));

// Mock graphql queries
vi.mock('#lib/graphql/queries/governance.js', () => ({
	GOVERNANCE_GLOBAL_DATA: 'GOVERNANCE_GLOBAL_DATA',
	GOVERNANCE_INITIATIVES_REGISTERED: 'GOVERNANCE_INITIATIVES_REGISTERED',
	USER_ALLOCATION_HISTORY: 'USER_ALLOCATION_HISTORY',
	TOTAL_ALLOCATION_HISTORY: 'TOTAL_ALLOCATION_HISTORY'
}));

// Mock BribeInitiative ABI
vi.mock('#lib/abi/index.js', () => ({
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
			const { governance } = await import('#lib/stores/governance.svelte.js');

			expect(governance.initiatives).toEqual([]);
			expect(governance.initiativeStates).toEqual({});
			expect(governance.initiativeVoteTotals).toEqual({});
			expect(governance.initiativeBribes).toEqual({});
			expect(governance.governanceState).toBe(null);
			expect(governance.userState).toBe(null);
		});

		it('has correct loading states initially', async () => {
			const { governance } = await import('#lib/stores/governance.svelte.js');

			expect(governance.initiativesLoading).toBe(false);
			expect(governance.statesLoading).toBe(false);
			expect(governance.userStateLoading).toBe(false);
		});

		it('has no errors initially', async () => {
			const { governance } = await import('#lib/stores/governance.svelte.js');

			expect(governance.initiativesError).toBe(null);
			expect(governance.statesError).toBe(null);
			expect(governance.userStateError).toBe(null);
		});
	});

	describe('votingPower helper function', () => {
		it('calculates voting power correctly', async () => {
			const { votingPower } = await import('#lib/stores/governance.svelte.js');

			const stakedLQTY = 1000n * 10n ** 18n; // 1000 LQTY
			const offset = 500n * 10n ** 18n;
			const timestamp = 1700000000n;

			const result = votingPower(stakedLQTY, offset, timestamp);

			// votingPower = lqty * t - offset
			const expected = stakedLQTY * timestamp - offset;
			expect(result).toBe(expected);
		});

		it('handles zero values', async () => {
			const { votingPower } = await import('#lib/stores/governance.svelte.js');

			expect(votingPower(0n, 0n, 1700000000n)).toBe(0n);
		});
	});

	describe('fetchKnownInitiatives', () => {
		it('returns empty object when URL is not configured', async () => {
			mockKnownInitiativesUrl = '';
			const { governance } = await import('#lib/stores/governance.svelte.js');

			const result = await governance.fetchKnownInitiatives();

			expect(result).toEqual({});
			expect(mockFetch).not.toHaveBeenCalled();
		});

		it('fetches and parses known initiatives from URL', async () => {
			mockKnownInitiativesUrl = 'https://example.com/initiatives.json';
			const { governance } = await import('#lib/stores/governance.svelte.js');

			mockFetch.mockResolvedValueOnce({
				ok: true,
				json: () =>
					Promise.resolve({
						[INITIATIVE_1]: { name: 'Initiative One', group: 'Core', url: 'https://one.com' },
						[INITIATIVE_2]: { name: 'Initiative Two' }
					})
			});

			const result = await governance.fetchKnownInitiatives();

			expect(mockFetch).toHaveBeenCalledWith(mockKnownInitiativesUrl, {
				signal: expect.any(AbortSignal)
			});
			expect(result[INITIATIVE_1.toLowerCase()]).toEqual({
				address: INITIATIVE_1,
				name: 'Initiative One',
				group: 'Core',
				url: 'https://one.com'
			});
			expect(result[INITIATIVE_2.toLowerCase()]).toEqual({
				address: INITIATIVE_2,
				name: 'Initiative Two',
				group: undefined,
				url: undefined
			});
		});

		it('drops an initiative link that is not https', async () => {
			mockKnownInitiativesUrl = 'https://example.com/initiatives.json';
			const { governance } = await import('#lib/stores/governance.svelte.js');

			mockFetch.mockResolvedValueOnce({
				ok: true,
				json: () =>
					Promise.resolve({
						[INITIATIVE_1]: { name: 'One', url: 'javascript:alert(document.cookie)' },
						[INITIATIVE_2]: { name: 'Two', url: 'http://two.example' }
					})
			});

			const result = await governance.fetchKnownInitiatives();

			expect(result[INITIATIVE_1.toLowerCase()].url).toBeUndefined();
			expect(result[INITIATIVE_2.toLowerCase()].url).toBeUndefined();
		});

		it('handles fetch errors gracefully', async () => {
			mockKnownInitiativesUrl = 'https://example.com/initiatives.json';
			const { governance } = await import('#lib/stores/governance.svelte.js');

			mockFetch.mockRejectedValueOnce(new Error('Network error'));

			const result = await governance.fetchKnownInitiatives();

			expect(result).toEqual({});
		});
	});

	describe('fetchInitiativeAddresses', () => {
		it('fetches from governance API when URL is configured (all registered)', async () => {
			mockGovernanceUrl = 'https://governance.example.com';
			const { governance } = await import('#lib/stores/governance.svelte.js');

			mockFetch.mockResolvedValueOnce({
				ok: true,
				json: () =>
					Promise.resolve({
						[INITIATIVE_1]: {},
						[INITIATIVE_2]: {}
					})
			});

			const result = await governance.fetchInitiativeAddresses();

			expect(mockFetch).toHaveBeenCalledWith(`${mockGovernanceUrl}/initiatives.json`, {
				signal: expect.any(AbortSignal)
			});
			expect(result).toContainEqual({ address: INITIATIVE_1, registered: true });
			expect(result).toContainEqual({ address: INITIATIVE_2, registered: true });
		});

		it('falls back to subgraph with registration flags when governance API fails', async () => {
			mockGovernanceUrl = 'https://governance.example.com';
			const { governance } = await import('#lib/stores/governance.svelte.js');

			mockFetch.mockRejectedValueOnce(new Error('API error'));
			mockGraphqlRequest.mockResolvedValueOnce({
				governanceInitiatives: [
					{ id: INITIATIVE_1, registered: true },
					{ id: INITIATIVE_2, registered: false }
				]
			});

			const result = await governance.fetchInitiativeAddresses();

			expect(mockGraphqlRequest).toHaveBeenCalledWith('GOVERNANCE_INITIATIVES_REGISTERED');
			expect(result).toContainEqual({ address: INITIATIVE_1, registered: true });
			expect(result).toContainEqual({ address: INITIATIVE_2, registered: false });
		});

		it('uses subgraph directly when governance URL not configured', async () => {
			mockGovernanceUrl = '';
			const { governance } = await import('#lib/stores/governance.svelte.js');

			mockGraphqlRequest.mockResolvedValueOnce({
				governanceInitiatives: [{ id: INITIATIVE_1, registered: true }]
			});

			const result = await governance.fetchInitiativeAddresses();

			expect(result).toEqual([{ address: INITIATIVE_1, registered: true }]);
		});

		it('falls back to the id-only query when the registered field is unavailable', async () => {
			// Older subgraph deployments predate the field: the whole
			// registered query errors; everything falls open to registered
			mockGovernanceUrl = '';
			const { governance } = await import('#lib/stores/governance.svelte.js');

			mockGraphqlRequest.mockRejectedValueOnce(new Error('Unknown field registered'));
			mockGraphqlRequest.mockResolvedValueOnce({
				governanceInitiatives: [{ id: INITIATIVE_1 }]
			});

			const result = await governance.fetchInitiativeAddresses();

			expect(mockGraphqlRequest).toHaveBeenNthCalledWith(1, 'GOVERNANCE_INITIATIVES_REGISTERED');
			expect(mockGraphqlRequest).toHaveBeenNthCalledWith(2, 'GOVERNANCE_GLOBAL_DATA');
			expect(result).toEqual([{ address: INITIATIVE_1, registered: true }]);
		});

		// "No initiatives" is a different answer from "couldn't ask": the vote
		// page showed an empty list and no message
		it('throws when the API and both subgraph queries fail', async () => {
			mockGovernanceUrl = 'https://governance.example.com';
			const { governance } = await import('#lib/stores/governance.svelte.js');

			mockFetch.mockRejectedValueOnce(new Error('API error'));
			mockGraphqlRequest.mockRejectedValueOnce(new Error('Subgraph error'));
			mockGraphqlRequest.mockRejectedValueOnce(new Error('Subgraph error'));

			await expect(governance.fetchInitiativeAddresses()).rejects.toThrow('Subgraph error');
		});

		it('returns an empty list when a source answers with none', async () => {
			mockGovernanceUrl = '';
			const { governance } = await import('#lib/stores/governance.svelte.js');

			mockGraphqlRequest.mockResolvedValueOnce({ governanceInitiatives: [] });

			expect(await governance.fetchInitiativeAddresses()).toEqual([]);
		});
	});

	describe('checkBribeInitiatives', () => {
		it('uses governance API when available', async () => {
			mockGovernanceUrl = 'https://governance.example.com';
			const { governance } = await import('#lib/stores/governance.svelte.js');

			mockFetch.mockResolvedValueOnce({
				ok: true,
				json: () =>
					Promise.resolve({
						[INITIATIVE_1.toLowerCase()]: {
							isBribeInitiative: true,
							bribeToken: '0xBribeToken'
						},
						[INITIATIVE_2.toLowerCase()]: {
							isBribeInitiative: false
						}
					})
			});

			const result = await governance.checkBribeInitiatives([INITIATIVE_1, INITIATIVE_2]);

			expect(result[INITIATIVE_1]).toEqual({
				isBribeInitiative: true,
				bribeToken: '0xBribeToken'
			});
			expect(result[INITIATIVE_2]).toEqual({
				isBribeInitiative: false
			});
		});

		it('falls back to contract calls when API unavailable', async () => {
			mockGovernanceUrl = '';
			const { governance } = await import('#lib/stores/governance.svelte.js');

			mockReadContracts.mockResolvedValueOnce([
				{ status: 'success', result: '0xBribeToken' },
				{ status: 'failure', error: new Error('Not a bribe') }
			]);

			const result = await governance.checkBribeInitiatives([INITIATIVE_1, INITIATIVE_2]);

			expect(result[INITIATIVE_1]).toEqual({
				isBribeInitiative: true,
				bribeToken: '0xBribeToken'
			});
			expect(result[INITIATIVE_2]).toEqual({
				isBribeInitiative: false
			});
		});
	});

	describe('checkBribeInitiatives when the multicall fails', () => {
		// Every initiative was marked "not a bribe initiative", and the bribes
		// panel then offered nothing to claim from any of them
		it('throws rather than saying none is a bribe initiative', async () => {
			mockGovernanceUrl = '';
			const { governance } = await import('#lib/stores/governance.svelte.js');

			mockReadContracts.mockRejectedValueOnce(new Error('rpc down'));

			await expect(governance.checkBribeInitiatives([INITIATIVE_1])).rejects.toThrow('rpc down');
		});
	});

	describe('fetchInitiatives', () => {
		// The list had no guard: a slow fetch for the previous account landed
		// over the current one's, with the wrong voted-on initiatives listed
		it('ignores an earlier fetch that lands after a later one', async () => {
			const { governance } = await import('#lib/stores/governance.svelte.js');

			let releaseFirst!: (value: unknown) => void;
			mockGraphqlRequest
				.mockReturnValueOnce(new Promise((resolve) => (releaseFirst = resolve)))
				.mockResolvedValueOnce({ governanceInitiatives: [{ id: INITIATIVE_2, registered: true }] });
			mockReadContracts.mockResolvedValue([
				{ status: 'failure', error: new Error('not a bribe initiative') }
			]);

			const first = governance.fetchInitiatives();
			await governance.fetchInitiatives();
			releaseFirst({ governanceInitiatives: [{ id: INITIATIVE_1, registered: true }] });
			await first;

			expect(governance.initiatives.map((i) => i.address)).toEqual([INITIATIVE_2]);
			expect(governance.initiativesLoading).toBe(false);
		});

		it('combines registered and known initiatives', async () => {
			mockGovernanceUrl = 'https://governance.example.com';
			mockKnownInitiativesUrl = 'https://known.example.com';
			const { governance } = await import('#lib/stores/governance.svelte.js');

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
			const { governance } = await import('#lib/stores/governance.svelte.js');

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
			const { governance } = await import('#lib/stores/governance.svelte.js');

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
			const { governance } = await import('#lib/stores/governance.svelte.js');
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
			const { governance } = await import('#lib/stores/governance.svelte.js');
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
			const { governance } = await import('#lib/stores/governance.svelte.js');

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
			const { governance } = await import('#lib/stores/governance.svelte.js');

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
			const { governance } = await import('#lib/stores/governance.svelte.js');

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

		// The period was read once per fetch, so a page left open across day 6
		// kept voting open and the cutoff guard off
		it('turns to the cutoff when the clock crosses day 6, without a refetch', async () => {
			vi.useFakeTimers();
			try {
				const { governance } = await import('#lib/stores/governance.svelte.js');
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

				vi.advanceTimersByTime(11_000);

				expect(governance.period).toBe('cutoff');
				expect(mockReadContracts).toHaveBeenCalledTimes(1);
				stop();
			} finally {
				vi.useRealTimers();
			}
		});

		it('sets loading state during fetch', async () => {
			const { governance } = await import('#lib/stores/governance.svelte.js');

			let resolveRequest: (value: unknown) => void;
			const promise = new Promise((resolve) => {
				resolveRequest = resolve;
			});
			mockReadContracts.mockReturnValueOnce(promise);

			const fetchPromise = governance.fetchGovernanceState();
			expect(governance.statesLoading).toBe(true);

			resolveRequest!([
				{ status: 'success', result: 0n },
				{ status: 'success', result: 0n },
				{ status: 'success', result: [0n, 0n] }
			]);
			await fetchPromise;

			expect(governance.statesLoading).toBe(false);
		});

		// readContracts allows failure by default, so a failed read comes back
		// as a failure entry, never a rejection. The old test mocked a
		// rejection and passed while the store turned the failure into epoch
		// 0 in the voting period, which switched the cutoff guard off.
		it('reports a failed read instead of reading it as zero', async () => {
			const { governance } = await import('#lib/stores/governance.svelte.js');

			mockReadContracts.mockResolvedValueOnce([
				{ status: 'failure', error: new Error('429 Too Many Requests') },
				{ status: 'success', result: 1700000000n },
				{ status: 'success', result: [0n, 0n] }
			]);

			await governance.fetchGovernanceState();

			expect(governance.governanceState).toBeNull();
			expect(governance.statesError?.message).toBe('Failed to read governance state');
			expect(governance.statesLoading).toBe(false);
		});

		it('keeps the last good state when a later read fails', async () => {
			const { governance } = await import('#lib/stores/governance.svelte.js');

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
			const { governance } = await import('#lib/stores/governance.svelte.js');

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

		it('handles empty initiatives array', async () => {
			const { governance } = await import('#lib/stores/governance.svelte.js');

			await governance.fetchInitiativeStates([]);

			expect(mockReadContracts).not.toHaveBeenCalled();
		});

		it('handles partial failures', async () => {
			const { governance } = await import('#lib/stores/governance.svelte.js');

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
		const bribeInitiative = (address: `0x${string}`, bribeToken?: `0x${string}`) => ({
			address,
			name: address,
			registered: true,
			isBribeInitiative: true,
			bribeToken
		});

		async function storeWith(initiatives: ReturnType<typeof bribeInitiative>[]) {
			const { governance } = await import('#lib/stores/governance.svelte.js');
			governance.governanceState = {
				epoch: 7n,
				epochStart: 0n,
				epochEnd: 604800n,
				countedVoteLQTY: 0n,
				countedVoteOffset: 0n
			};
			governance.initiatives = [
				...initiatives,
				{ address: INITIATIVE_2, name: 'Not a bribe', registered: true, isBribeInitiative: false }
			];
			return governance;
		}

		it("reads each bribe initiative's bribe for the epoch, with its token's symbol", async () => {
			const governance = await storeWith([
				bribeInitiative(INITIATIVE_1, TOKEN_1),
				bribeInitiative('0x3333333333333333333333333333333333333333', TOKEN_2)
			]);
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

		it('reads nothing, and reports nothing, without an epoch or a bribe initiative', async () => {
			const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
			const governance = await storeWith([]);
			await governance.fetchCurrentEpochBribes();

			governance.governanceState = null;
			governance.initiatives = [bribeInitiative(INITIATIVE_1)];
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
			const { governance } = await import('#lib/stores/governance.svelte.js');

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
			const { governance } = await import('#lib/stores/governance.svelte.js');

			await governance.fetchInitiativeVoteTotals([]);

			expect(mockReadContracts).not.toHaveBeenCalled();
		});
	});

	describe('fetchUserState', () => {
		it('fetches user governance state', async () => {
			const { governance } = await import('#lib/stores/governance.svelte.js');

			// Set up initiatives first
			governance.initiatives = [
				{ address: INITIATIVE_1, name: 'Test', registered: true, isBribeInitiative: false },
				{ address: INITIATIVE_2, name: 'Test2', registered: true, isBribeInitiative: false }
			];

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
			const { governance } = await import('#lib/stores/governance.svelte.js');

			governance.initiatives = [
				{ address: INITIATIVE_1, name: 'Test', registered: true, isBribeInitiative: false }
			];

			mockReadContract.mockResolvedValueOnce([0n, 0n, 0n, 0n]);
			mockReadContracts.mockResolvedValueOnce([
				{ status: 'success', result: [0n, 0n, 0n, 0n] } // no allocation
			]);

			await governance.fetchUserState(USER_ADDRESS);

			expect(governance.userState?.allocations).toHaveLength(0);
		});

		it('sets loading state during fetch', async () => {
			const { governance } = await import('#lib/stores/governance.svelte.js');

			governance.initiatives = [];

			let resolveRequest: (value: unknown) => void;
			const promise = new Promise((resolve) => {
				resolveRequest = resolve;
			});
			mockReadContract.mockReturnValueOnce(promise);

			const fetchPromise = governance.fetchUserState(USER_ADDRESS);
			expect(governance.userStateLoading).toBe(true);

			mockReadContracts.mockResolvedValueOnce([]);
			resolveRequest!([0n, 0n, 0n, 0n]);
			await fetchPromise;

			expect(governance.userStateLoading).toBe(false);
		});

		it('handles errors gracefully', async () => {
			const { governance } = await import('#lib/stores/governance.svelte.js');

			mockReadContract.mockRejectedValueOnce(new Error('RPC error'));

			await governance.fetchUserState(USER_ADDRESS);

			expect(governance.userStateError).toBeInstanceOf(Error);
			expect(governance.userStateLoading).toBe(false);
		});

		// A failed allocation read was skipped, so the initiative looked
		// unallocated, and a vote sized from that state left it out of the
		// reset list
		it('reports a failed allocation read instead of leaving it out', async () => {
			const { governance } = await import('#lib/stores/governance.svelte.js');

			governance.initiatives = [
				{ address: INITIATIVE_1, name: 'Test', registered: true, isBribeInitiative: false },
				{ address: INITIATIVE_2, name: 'Test2', registered: true, isBribeInitiative: false }
			];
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
				const { governance } = await import('#lib/stores/governance.svelte.js');
				governance.initiatives = [];
				mockReadContract.mockResolvedValueOnce([staked, 0n, 0n, 0n]);
				mockReadContracts.mockResolvedValueOnce([]);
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
				const { governance } = await import('#lib/stores/governance.svelte.js');
				governance.initiatives = [];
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

			it('keeps the stake on screen while the same account refreshes', async () => {
				const governance = await loadedFor(USER_ADDRESS, STAKE_A);

				mockReadContract.mockReturnValueOnce(new Promise(() => {}));
				void governance.fetchUserState(USER_ADDRESS);

				expect(governance.userState?.stakedLQTY).toBe(STAKE_A);
			});
		});
	});

	describe('fetchUserAllocationHistory', () => {
		it('fetches from governance API when available', async () => {
			mockGovernanceUrl = 'https://governance.example.com';
			const { governance } = await import('#lib/stores/governance.svelte.js');

			mockFetch.mockResolvedValueOnce({
				ok: true,
				json: () =>
					Promise.resolve([
						{
							epoch: 5,
							initiative: INITIATIVE_1,
							voteLQTY: '1000',
							vetoLQTY: '0',
							voteOffset: '500',
							vetoOffset: '0'
						}
					])
			});

			const result = await governance.fetchUserAllocationHistory(USER_ADDRESS);

			expect(mockFetch).toHaveBeenCalledWith(
				`${mockGovernanceUrl}/allocation/user/${USER_ADDRESS.toLowerCase()}.json`,
				{ signal: expect.any(AbortSignal) }
			);
			expect(result).toHaveLength(1);
			expect(result[0].epoch).toBe(5);
			expect(result[0].voteLQTY).toBe(1000n);
		});

		it('falls back to subgraph when API fails', async () => {
			mockGovernanceUrl = 'https://governance.example.com';
			const { governance } = await import('#lib/stores/governance.svelte.js');

			mockFetch.mockRejectedValueOnce(new Error('API error'));
			mockGraphqlRequest.mockResolvedValueOnce({
				governanceAllocations: [
					{
						epoch: 5,
						initiative: { id: INITIATIVE_1 },
						voteLQTY: '1000',
						vetoLQTY: '0',
						voteOffset: '500',
						vetoOffset: '0'
					}
				]
			});

			const result = await governance.fetchUserAllocationHistory(USER_ADDRESS);

			expect(result).toHaveLength(1);
			expect(result[0].initiative).toBe(INITIATIVE_1);
		});

		// An empty history means "never voted": the bribes panel said "No bribes
		// available to claim" to a voter whose history it couldn't read
		it('throws on complete failure', async () => {
			mockGovernanceUrl = 'https://governance.example.com';
			const { governance } = await import('#lib/stores/governance.svelte.js');

			mockFetch.mockRejectedValueOnce(new Error('API error'));
			mockGraphqlRequest.mockRejectedValueOnce(new Error('Subgraph error'));

			await expect(governance.fetchUserAllocationHistory(USER_ADDRESS)).rejects.toThrow(
				'Subgraph error'
			);
		});

		it('returns an empty history for an account that never voted', async () => {
			mockGovernanceUrl = '';
			const { governance } = await import('#lib/stores/governance.svelte.js');
			mockGraphqlRequest.mockResolvedValueOnce({ governanceAllocations: [] });

			expect(await governance.fetchUserAllocationHistory(USER_ADDRESS)).toEqual([]);
		});
	});

	describe('fetchTotalAllocationHistory', () => {
		it('throws on complete failure', async () => {
			mockGovernanceUrl = 'https://governance.example.com';
			const { governance } = await import('#lib/stores/governance.svelte.js');

			mockFetch.mockRejectedValueOnce(new Error('API error'));
			mockGraphqlRequest.mockRejectedValueOnce(new Error('Subgraph error'));

			await expect(governance.fetchTotalAllocationHistory(INITIATIVE_1)).rejects.toThrow(
				'Subgraph error'
			);
		});

		it('fetches from governance API when available', async () => {
			mockGovernanceUrl = 'https://governance.example.com';
			const { governance } = await import('#lib/stores/governance.svelte.js');

			mockFetch.mockResolvedValueOnce({
				ok: true,
				json: () =>
					Promise.resolve([
						{
							epoch: 5,
							voteLQTY: '10000',
							vetoLQTY: '500',
							voteOffset: '5000',
							vetoOffset: '250'
						}
					])
			});

			const result = await governance.fetchTotalAllocationHistory(INITIATIVE_1);

			expect(mockFetch).toHaveBeenCalledWith(
				`${mockGovernanceUrl}/allocation/total/${INITIATIVE_1.toLowerCase()}.json`,
				{ signal: expect.any(AbortSignal) }
			);
			expect(result).toHaveLength(1);
			expect(result[0].voteLQTY).toBe(10000n);
		});

		it('falls back to subgraph when API fails', async () => {
			mockGovernanceUrl = 'https://governance.example.com';
			const { governance } = await import('#lib/stores/governance.svelte.js');

			mockFetch.mockRejectedValueOnce(new Error('API error'));
			mockGraphqlRequest.mockResolvedValueOnce({
				governanceAllocations: [
					{
						epoch: 5,
						voteLQTY: '10000',
						vetoLQTY: '500',
						voteOffset: '5000',
						vetoOffset: '250'
					}
				]
			});

			const result = await governance.fetchTotalAllocationHistory(INITIATIVE_1);

			expect(result).toHaveLength(1);
		});
	});

	describe('derived values', () => {
		// Voting power is lqty * t - offset; with offset = lqty * t0 it is
		// lqty * (t - t0). At NOW, 4,000 LQTY staked 1,000 s ago in all, of which
		// 3,000 has voted, and this user's 100 staked 1,000 s ago.
		const NOW = 1_800_000_000;
		const age = (lqty: bigint) => lqty * BigInt(NOW - 1000);
		const LQTY = 10n ** 18n;
		const userState = {
			unallocatedLQTY: 100n * LQTY,
			unallocatedOffset: age(100n * LQTY),
			allocatedLQTY: 0n,
			allocatedOffset: 0n,
			stakedLQTY: 100n * LQTY,
			stakedOffset: age(100n * LQTY),
			allocations: []
		};

		// Counted votes leave out the 1,000 LQTY that hasn't voted, which
		// gave 100 / 3,000 = 3.33% for a stake of 100 / 4,000 = 2.5%
		it('shares voting power out of all staked LQTY, not just the counted votes', async () => {
			const { governance } = await import('#lib/stores/governance.svelte.js');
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
			governance.governanceState = {
				epoch: 5n,
				epochStart: 1700000000n,
				epochEnd: 1700604800n,
				countedVoteLQTY: 3000n * LQTY,
				countedVoteOffset: age(3000n * LQTY)
			};
			governance.userState = userState;
			governance.nowSec = NOW;

			expect(governance.userVotingPowerShare).toBe(0.025);
		});

		it('leaves the share unknown until the total stake loads', async () => {
			const { governance } = await import('#lib/stores/governance.svelte.js');
			mockGraphqlRequest.mockRejectedValueOnce(new Error('subgraph down'));
			await governance.fetchTotalStake();
			governance.userState = userState;
			governance.nowSec = NOW;

			expect(governance.totalStake).toBeNull();
			expect(governance.userVotingPowerShare).toBeNull();
		});

		it('calculates userVotingPower from userState', async () => {
			const { governance } = await import('#lib/stores/governance.svelte.js');

			governance.userState = {
				unallocatedLQTY: 500n * 10n ** 18n,
				unallocatedOffset: 250n * 10n ** 18n,
				allocatedLQTY: 1000n * 10n ** 18n,
				allocatedOffset: 500n * 10n ** 18n,
				stakedLQTY: 1500n * 10n ** 18n,
				stakedOffset: 750n * 10n ** 18n,
				allocations: []
			};

			expect(governance.userVotingPower).toBeGreaterThan(0n);
		});

		it('returns 0n for userVotingPower when no user state', async () => {
			const { governance } = await import('#lib/stores/governance.svelte.js');

			expect(governance.userVotingPower).toBe(0n);
		});
	});

	describe('getInitiativesWithData', () => {
		it('combines initiatives with their states and vote totals', async () => {
			const { governance } = await import('#lib/stores/governance.svelte.js');

			governance.initiatives = [
				{
					address: INITIATIVE_1,
					name: 'Test Initiative',
					registered: true,
					isBribeInitiative: false
				}
			];
			governance.initiativeStates = {
				[INITIATIVE_1]: {
					address: INITIATIVE_1,
					status: 'claimable',
					lastEpochClaim: 4n,
					claimableAmount: 1000n
				}
			};
			governance.initiativeVoteTotals = {
				[INITIATIVE_1]: {
					address: INITIATIVE_1,
					voteLQTY: 5000n,
					voteOffset: 2500n,
					vetoLQTY: 100n,
					vetoOffset: 50n
				}
			};

			const result = governance.getInitiativesWithData();

			expect(result).toHaveLength(1);
			expect(result[0].name).toBe('Test Initiative');
			expect(result[0].state?.status).toBe('claimable');
			expect(result[0].voteTotals?.voteLQTY).toBe(5000n);
		});
	});

	describe('resetUserState', () => {
		it('clears user state and error', async () => {
			const { governance } = await import('#lib/stores/governance.svelte.js');

			governance.userState = {
				unallocatedLQTY: 1000n,
				unallocatedOffset: 500n,
				allocatedLQTY: 0n,
				allocatedOffset: 0n,
				stakedLQTY: 1000n,
				stakedOffset: 500n,
				allocations: []
			};
			governance.userStateError = new Error('Previous error');

			governance.resetUserState();

			expect(governance.userState).toBe(null);
			expect(governance.userStateError).toBe(null);
		});

		it('stops the loading state of the fetch it cancels', async () => {
			const { governance } = await import('#lib/stores/governance.svelte.js');
			governance.initiatives = [];
			mockReadContract.mockReturnValueOnce(new Promise(() => {}));
			void governance.fetchUserState(USER_ADDRESS);
			expect(governance.userStateLoading).toBe(true);

			governance.resetUserState();

			expect(governance.userStateLoading).toBe(false);
		});
	});

	describe('refresh', () => {
		it('fetches all data in correct order', async () => {
			mockGovernanceUrl = 'https://governance.example.com';
			const { governance } = await import('#lib/stores/governance.svelte.js');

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
		it('a slow earlier refresh does not fetch user state after a newer one', async () => {
			mockGovernanceUrl = 'https://governance.example.com';
			const { governance } = await import('#lib/stores/governance.svelte.js');

			mockFetch.mockResolvedValue({ ok: true, json: () => Promise.resolve({}) });
			mockReadContracts.mockResolvedValue([]);
			mockReadContract.mockResolvedValue([0n, 0n, 0n, 0n]);

			const userStateSpy = vi.spyOn(governance, 'fetchUserState').mockResolvedValue(undefined);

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

			expect(userStateSpy).toHaveBeenCalledTimes(1);
			expect(userStateSpy).toHaveBeenCalledWith(USER_ADDRESS);
		});

		it('resetUserState invalidates an in-flight refresh', async () => {
			mockGovernanceUrl = 'https://governance.example.com';
			const { governance } = await import('#lib/stores/governance.svelte.js');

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
			const { governance } = await import('#lib/stores/governance.svelte.js');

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
});

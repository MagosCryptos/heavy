import { describe, it, expect, beforeEach, vi, afterEach } from 'vitest';

// Mock wagmi
const mockReadContract = vi.fn();
const mockReadContracts = vi.fn();

vi.mock('@wagmi/core', () => ({
	getBlockNumber: async () => 1n,
	getBlock: async () => ({
		number: 1n,
		hash: '0x0000000000000000000000000000000000000000000000000000000000000001'
	}),
	getClient: () => undefined,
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

describe('governance readers', () => {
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

	describe('fetchKnownInitiatives', () => {
		it('returns empty object when URL is not configured', async () => {
			mockKnownInitiativesUrl = '';
			const readers = await import('#lib/internals/governance/readers.js');

			const result = await readers.fetchKnownInitiatives();

			expect(result).toEqual({});
			expect(mockFetch).not.toHaveBeenCalled();
		});

		it('fetches and parses known initiatives from URL', async () => {
			mockKnownInitiativesUrl = 'https://example.com/initiatives.json';
			const readers = await import('#lib/internals/governance/readers.js');

			mockFetch.mockResolvedValueOnce({
				ok: true,
				json: () =>
					Promise.resolve({
						[INITIATIVE_1]: { name: 'Initiative One', group: 'Core', url: 'https://one.com' },
						[INITIATIVE_2]: { name: 'Initiative Two' }
					})
			});

			const result = await readers.fetchKnownInitiatives();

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
			const readers = await import('#lib/internals/governance/readers.js');

			mockFetch.mockResolvedValueOnce({
				ok: true,
				json: () =>
					Promise.resolve({
						[INITIATIVE_1]: { name: 'One', url: 'javascript:alert(document.cookie)' },
						[INITIATIVE_2]: { name: 'Two', url: 'http://two.example' }
					})
			});

			const result = await readers.fetchKnownInitiatives();

			expect(result[INITIATIVE_1.toLowerCase()]!.url).toBeUndefined();
			expect(result[INITIATIVE_2.toLowerCase()]!.url).toBeUndefined();
		});

		it('handles fetch errors gracefully', async () => {
			mockKnownInitiativesUrl = 'https://example.com/initiatives.json';
			const readers = await import('#lib/internals/governance/readers.js');

			mockFetch.mockRejectedValueOnce(new Error('Network error'));

			const result = await readers.fetchKnownInitiatives();

			expect(result).toEqual({});
		});
	});

	describe('fetchInitiativeAddresses', () => {
		it('fetches from governance API when URL is configured (all registered)', async () => {
			mockGovernanceUrl = 'https://governance.example.com';
			const readers = await import('#lib/internals/governance/readers.js');

			mockFetch.mockResolvedValueOnce({
				ok: true,
				json: () =>
					Promise.resolve({
						[INITIATIVE_1]: {},
						[INITIATIVE_2]: {}
					})
			});

			const result = await readers.fetchInitiativeAddresses();

			expect(mockFetch).toHaveBeenCalledWith(`${mockGovernanceUrl}/initiatives.json`, {
				signal: expect.any(AbortSignal)
			});
			expect(result).toContainEqual({ address: INITIATIVE_1, registered: true });
			expect(result).toContainEqual({ address: INITIATIVE_2, registered: true });
		});

		it('falls back to subgraph with registration flags when governance API fails', async () => {
			mockGovernanceUrl = 'https://governance.example.com';
			const readers = await import('#lib/internals/governance/readers.js');

			mockFetch.mockRejectedValueOnce(new Error('API error'));
			mockGraphqlRequest.mockResolvedValueOnce({
				governanceInitiatives: [
					{ id: INITIATIVE_1, registered: true },
					{ id: INITIATIVE_2, registered: false }
				]
			});

			const result = await readers.fetchInitiativeAddresses();

			expect(mockGraphqlRequest).toHaveBeenCalledWith('GOVERNANCE_INITIATIVES_REGISTERED');
			expect(result).toContainEqual({ address: INITIATIVE_1, registered: true });
			expect(result).toContainEqual({ address: INITIATIVE_2, registered: false });
		});

		it('uses subgraph directly when governance URL not configured', async () => {
			mockGovernanceUrl = '';
			const readers = await import('#lib/internals/governance/readers.js');

			mockGraphqlRequest.mockResolvedValueOnce({
				governanceInitiatives: [{ id: INITIATIVE_1, registered: true }]
			});

			const result = await readers.fetchInitiativeAddresses();

			expect(result).toEqual([{ address: INITIATIVE_1, registered: true }]);
		});

		it('falls back to the id-only query when the registered field is unavailable', async () => {
			// Older subgraph deployments predate the field: the whole
			// registered query errors; everything falls open to registered
			mockGovernanceUrl = '';
			const readers = await import('#lib/internals/governance/readers.js');

			mockGraphqlRequest.mockRejectedValueOnce(new Error('Unknown field registered'));
			mockGraphqlRequest.mockResolvedValueOnce({
				governanceInitiatives: [{ id: INITIATIVE_1 }]
			});

			const result = await readers.fetchInitiativeAddresses();

			expect(mockGraphqlRequest).toHaveBeenNthCalledWith(1, 'GOVERNANCE_INITIATIVES_REGISTERED');
			expect(mockGraphqlRequest).toHaveBeenNthCalledWith(2, 'GOVERNANCE_GLOBAL_DATA');
			expect(result).toEqual([{ address: INITIATIVE_1, registered: true }]);
		});

		// "No initiatives" is a different answer from "couldn't ask": the vote
		// page showed an empty list and no message
		it('throws when the API and both subgraph queries fail', async () => {
			mockGovernanceUrl = 'https://governance.example.com';
			const readers = await import('#lib/internals/governance/readers.js');

			mockFetch.mockRejectedValueOnce(new Error('API error'));
			mockGraphqlRequest.mockRejectedValueOnce(new Error('Subgraph error'));
			mockGraphqlRequest.mockRejectedValueOnce(new Error('Subgraph error'));

			await expect(readers.fetchInitiativeAddresses()).rejects.toThrow('Subgraph error');
		});

		it('returns an empty list when a source answers with none', async () => {
			mockGovernanceUrl = '';
			const readers = await import('#lib/internals/governance/readers.js');

			mockGraphqlRequest.mockResolvedValueOnce({ governanceInitiatives: [] });

			expect(await readers.fetchInitiativeAddresses()).toEqual([]);
		});
	});

	describe('checkBribeInitiatives', () => {
		it('uses governance API when available', async () => {
			mockGovernanceUrl = 'https://governance.example.com';
			const readers = await import('#lib/internals/governance/readers.js');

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

			const result = await readers.checkBribeInitiatives([INITIATIVE_1, INITIATIVE_2]);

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
			const readers = await import('#lib/internals/governance/readers.js');

			mockReadContracts.mockResolvedValueOnce([
				{ status: 'success', result: '0xBribeToken' },
				{ status: 'failure', error: new Error('Not a bribe') }
			]);

			const result = await readers.checkBribeInitiatives([INITIATIVE_1, INITIATIVE_2]);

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
			const readers = await import('#lib/internals/governance/readers.js');

			mockReadContracts.mockRejectedValueOnce(new Error('rpc down'));

			await expect(readers.checkBribeInitiatives([INITIATIVE_1])).rejects.toThrow('rpc down');
		});
	});

	// A claim of bribes names rows of these two, and the contract refuses one
	// that is not the latest there is
	describe('an allocation history', () => {
		const GOVERNANCE = 'https://governance.example.com';
		const row = { voteLQTY: '1000', vetoLQTY: '30', voteOffset: '500', vetoOffset: '7' };
		const votes = { voteLQTY: 1000n, vetoLQTY: 30n, voteOffset: 500n, vetoOffset: 7n };

		/** The governance API's files, by their name; one it lacks is a 404 */
		function serve(files: Record<string, unknown>) {
			mockGovernanceUrl = GOVERNANCE;
			mockFetch.mockImplementation(async (url: string) => {
				const file = files[url.slice(GOVERNANCE.length + 1)];
				return { ok: file !== undefined, status: 404, json: async () => file };
			});
		}
		const user = async () =>
			(await import('#lib/internals/governance/readers.js')).fetchUserAllocationHistory(
				USER_ADDRESS
			);
		const total = async () =>
			(await import('#lib/internals/governance/readers.js')).fetchTotalAllocationHistory(
				INITIATIVE_1
			);
		const USER_FILE = `allocation/user/${USER_ADDRESS.toLowerCase()}.json`;
		const TOTAL_FILE = `allocation/total/${INITIATIVE_1}.json`;

		// It has the epoch that has just ended, and the API's files not for an hour or more
		it('is the subgraph’s, which has every row there is, and asks the API for nothing', async () => {
			serve({ [USER_FILE]: [], [TOTAL_FILE]: [], 'latest_completed_epoch.json': 4 });
			// An epoch is a BigInt there, so it arrives as text. Left so, the
			// bribe scan never found the row it was to leave out, and asked the
			// chain without end
			mockGraphqlRequest.mockImplementation(async (query: string) => ({
				governanceAllocations: [
					query === 'USER_ALLOCATION_HISTORY'
						? { epoch: '5', initiative: { id: INITIATIVE_1 }, ...row }
						: { epoch: '5', ...row }
				]
			}));

			expect(await user()).toEqual({
				rows: [{ epoch: 5, initiative: INITIATIVE_1, ...votes }],
				upTo: null
			});
			expect(await total()).toEqual({ rows: [{ epoch: 5, ...votes }], upTo: null });
			expect(mockFetch).not.toHaveBeenCalled();
		});

		it('is the API’s with the subgraph down, newest first, up to the epoch its files cover', async () => {
			mockGraphqlRequest.mockRejectedValue(new Error('Subgraph error'));
			serve({
				[USER_FILE]: [2, 9, 5].map((epoch) => ({ epoch, initiative: INITIATIVE_1, ...row })),
				[TOTAL_FILE]: [3, 8].map((epoch) => ({ epoch, ...row })),
				'latest_completed_epoch.json': 9
			});

			expect(await user()).toEqual({
				rows: [9, 5, 2].map((epoch) => ({ epoch, initiative: INITIATIVE_1, ...votes })),
				upTo: 9
			});
			expect(await total()).toEqual({
				rows: [8, 3].map((epoch) => ({ epoch, ...votes })),
				upTo: 9
			});
		});

		// An empty history means "never voted": the bribes panel said "No bribes
		// available to claim" to a voter whose history it couldn't read
		it('fails when neither has it, or the API does not say what its file covers', async () => {
			mockGraphqlRequest.mockRejectedValue(new Error('Subgraph error'));
			serve({ 'latest_completed_epoch.json': 9 });
			await expect(user()).rejects.toThrow('HTTP 404');
			await expect(total()).rejects.toThrow('HTTP 404');

			vi.resetModules();
			serve({ [USER_FILE]: [], [TOTAL_FILE]: [] });
			await expect(user()).rejects.toThrow('HTTP 404');
			await expect(total()).rejects.toThrow('HTTP 404');

			vi.resetModules();
			serve({ [USER_FILE]: [], [TOTAL_FILE]: [], 'latest_completed_epoch.json': {} });
			await expect(user()).rejects.toThrow('Expected an epoch');
			await expect(total()).rejects.toThrow('Expected an epoch');
		});

		// The scan would skip the row and take an older one for the latest
		it('fails with a row that says no epoch', async () => {
			mockGraphqlRequest.mockRejectedValue(new Error('Subgraph error'));
			serve({ [TOTAL_FILE]: [row], 'latest_completed_epoch.json': 9 });

			await expect(total()).rejects.toThrow();
		});

		it('fails with the subgraph where no API is configured', async () => {
			mockGraphqlRequest.mockRejectedValue(new Error('Subgraph error'));

			await expect(user()).rejects.toThrow('Subgraph error');
			await expect(total()).rejects.toThrow('Subgraph error');
		});

		it('is empty for an account that never voted', async () => {
			mockGraphqlRequest.mockResolvedValue({ governanceAllocations: [] });

			expect((await user()).rows).toEqual([]);
		});
	});

	describe('fetchKnownInitiatives keys', () => {
		it('lists each initiative under its lowercased address', async () => {
			mockKnownInitiativesUrl = 'https://example.com/initiatives.json';
			const readers = await import('#lib/internals/governance/readers.js');
			const checksummed = '0xAbCdEf0000000000000000000000000000000001';
			mockFetch.mockResolvedValueOnce({
				ok: true,
				json: () => Promise.resolve({ [checksummed]: { name: 'Mixed case' } })
			});

			const result = await readers.fetchKnownInitiatives();

			expect(Object.keys(result)).toEqual([checksummed.toLowerCase()]);
			expect(result[checksummed.toLowerCase()]?.address).toBe(checksummed);
		});
	});

	describe('fetchTotalStake', () => {
		it('adds the allocated and the unallocated LQTY and offset', async () => {
			mockGraphqlRequest.mockResolvedValueOnce({
				governanceVotingPower: {
					allocatedLQTY: '100',
					unallocatedLQTY: '20',
					allocatedOffset: '7',
					unallocatedOffset: '3'
				}
			});
			const readers = await import('#lib/internals/governance/readers.js');

			expect(await readers.fetchTotalStake()).toEqual({ lqty: 120n, offset: 10n });
		});

		it('is nothing when the subgraph has no total', async () => {
			mockGraphqlRequest.mockResolvedValueOnce({ governanceVotingPower: null });
			const readers = await import('#lib/internals/governance/readers.js');

			expect(await readers.fetchTotalStake()).toBe(null);
		});

		it('fails when the subgraph does', async () => {
			mockGraphqlRequest.mockRejectedValueOnce(new Error('subgraph down'));
			const readers = await import('#lib/internals/governance/readers.js');

			await expect(readers.fetchTotalStake()).rejects.toThrow('subgraph down');
		});
	});

	describe('the contract readers', () => {
		const functionNames = (call: number) =>
			mockReadContracts.mock.calls[call]![1].contracts.map(
				(c: { functionName: string }) => c.functionName
			);

		it('readGovernanceState reads the epoch, when it began and the counted votes, in that order', async () => {
			mockReadContracts.mockResolvedValueOnce([
				{ status: 'success', result: 5n },
				{ status: 'success', result: 1_700_000_000n },
				{ status: 'success', result: [11n, 22n] }
			]);
			const readers = await import('#lib/internals/governance/readers.js');

			const state = await readers.readGovernanceState();

			expect(functionNames(0)).toEqual(['epoch', 'epochStart', 'globalState']);
			expect(state).toEqual({
				epoch: 5n,
				epochStart: 1_700_000_000n,
				epochEnd: 1_700_604_800n,
				countedVoteLQTY: 11n,
				countedVoteOffset: 22n
			});
		});

		it('readGovernanceState fails when a read does, rather than reading it as zero', async () => {
			mockReadContracts.mockResolvedValueOnce([
				{ status: 'failure', error: new Error('reverted') },
				{ status: 'success', result: 1n },
				{ status: 'success', result: [0n, 0n] }
			]);
			const readers = await import('#lib/internals/governance/readers.js');

			await expect(readers.readGovernanceState()).rejects.toThrow();
		});

		it('readInitiativeStates asks each initiative for its state, and names the status', async () => {
			mockReadContracts.mockResolvedValueOnce([
				{ status: 'success', result: [3, 4n, 5n] },
				{ status: 'failure', error: new Error('reverted') }
			]);
			const readers = await import('#lib/internals/governance/readers.js');

			const states = await readers.readInitiativeStates([INITIATIVE_1, INITIATIVE_2]);

			expect(functionNames(0)).toEqual(['getInitiativeState', 'getInitiativeState']);
			expect(
				mockReadContracts.mock.calls[0]![1].contracts.map((c: { args: unknown[] }) => c.args)
			).toEqual([[INITIATIVE_1], [INITIATIVE_2]]);
			expect(states).toEqual({
				[INITIATIVE_1]: {
					address: INITIATIVE_1,
					status: 'claimable',
					lastEpochClaim: 4n,
					claimableAmount: 5n
				}
			});
		});

		it('readInitiativeVoteTotals asks each initiative for its votes, and leaves out a failed read', async () => {
			mockReadContracts.mockResolvedValueOnce([
				{ status: 'success', result: [1n, 2n, 3n, 4n, 5n] },
				{ status: 'failure', error: new Error('reverted') }
			]);
			const readers = await import('#lib/internals/governance/readers.js');

			const totals = await readers.readInitiativeVoteTotals([INITIATIVE_1, INITIATIVE_2]);

			expect(functionNames(0)).toEqual(['initiativeStates', 'initiativeStates']);
			expect(totals).toEqual({
				[INITIATIVE_1]: {
					address: INITIATIVE_1,
					voteLQTY: 1n,
					voteOffset: 2n,
					vetoLQTY: 3n,
					vetoOffset: 4n
				}
			});
		});

		it('readCurrentEpochBribes does not ask for symbols when no bribe has a token', async () => {
			mockReadContracts.mockResolvedValueOnce([{ status: 'success', result: [1n, 2n, 3n] }]);
			const readers = await import('#lib/internals/governance/readers.js');

			const bribes = await readers.readCurrentEpochBribes(
				[{ address: INITIATIVE_1, name: 'A', registered: true, isBribeInitiative: true }],
				7n
			);

			expect(mockReadContracts).toHaveBeenCalledTimes(1);
			expect(bribes[INITIATIVE_1]).toMatchObject({ boldAmount: 1n, tokenAmount: 2n });
		});
	});
});

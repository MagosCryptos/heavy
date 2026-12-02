import { describe, it, expect, beforeEach, vi, afterEach } from 'vitest';
import { BLOCK_TIME_MS } from '#lib/utils/timing.js';
import { settled } from '../mocks/settled.js';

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

// Mock known delegates URL - controllable per test
let mockKnownDelegatesUrl = '';

vi.mock('#lib/internals/web3/index.js', () => ({
	wagmiConfig: {},
	getBranchContract: vi.fn((branchId: number, contractName: string) => ({
		abi: [],
		address: `0x${branchId}${contractName}` as `0x${string}`
	}))
}));

vi.mock('#lib/internals/web3/env.js', () => ({
	CHAIN_CONFIG: { id: 1, name: 'Ethereum' },
	getBranch: vi.fn((branchId: number) => ({
		id: branchId,
		symbol: ['ETH', 'WSTETH', 'RETH'][branchId],
		name: ['Wrapped ETH', 'Wrapped stETH', 'Rocket Pool ETH'][branchId]
	})),
	get KNOWN_DELEGATES_URL() {
		return mockKnownDelegatesUrl;
	}
}));

// Mock graphql client
const mockGraphqlRequest = vi.fn();

vi.mock('#lib/internals/graphql/index.js', () => ({
	graphQuery: (...args: unknown[]) => mockGraphqlRequest(...args),
	INTEREST_BATCHES: 'INTEREST_BATCHES_QUERY'
}));

// Mock fetch
const mockFetch = vi.fn();
global.fetch = mockFetch;

// Test data
const DELEGATE_1 = '0x1111111111111111111111111111111111111111' as `0x${string}`;
const DELEGATE_2 = '0x2222222222222222222222222222222222222222' as `0x${string}`;

const mockKnownDelegatesData = [
	{
		name: 'DeFi Protocol',
		url: 'https://defi.example.com',
		strategies: [
			{
				name: 'Conservative',
				address: DELEGATE_1,
				branches: ['ETH', 'WSTETH']
			},
			{
				name: 'Aggressive',
				address: DELEGATE_2,
				branches: ['ETH'],
				hide: false
			}
		]
	},
	{
		name: 'Hidden Provider',
		url: 'https://hidden.example.com',
		strategies: [
			{
				name: 'Hidden Strategy',
				address: '0x3333333333333333333333333333333333333333',
				branches: ['ETH'],
				hide: true
			}
		]
	}
];

const mockBatchData = {
	interestBatches: [
		{
			id: '0:0x1111111111111111111111111111111111111111',
			batchManager: DELEGATE_1,
			debt: '1000000000000000000000000', // 1M BOLD
			coll: '500000000000000000000', // 500 ETH
			annualInterestRate: '50000000000000000', // 5%
			annualManagementFee: '10000000000000000' // 1%
		}
	]
};

const stops: (() => void)[] = [];

/** The state object, as loaded */
async function load() {
	const { delegates } = await import('#lib/state/protocol/delegates.svelte.js');
	return delegates;
}

/** The state object, with the delegate picker open: something shows the list */
async function loadShown() {
	const delegates = await load();
	await showList(delegates);
	return delegates;
}

/** A picker that shows the list until the stop this returns */
async function showList(delegates: Awaited<ReturnType<typeof load>>) {
	const { show } = await import('#lib/web3state/testing.svelte.js');
	const stop = show(() => delegates.knownDelegates);
	stops.push(stop);
	return stop;
}

describe('delegates', () => {
	beforeEach(async () => {
		vi.clearAllMocks();
		mockKnownDelegatesUrl = '';
		vi.resetModules();
	});

	afterEach(() => {
		stops.splice(0).forEach((stop) => stop());
		mockKnownDelegatesUrl = '';
	});

	describe('initialization', () => {
		it('starts with null known delegates when URL not configured', async () => {
			mockKnownDelegatesUrl = '';
			const delegates = await loadShown();

			expect(delegates.knownDelegates).toBe(null);
			expect(delegates.knownDelegatesLoading).toBe(false);
			expect(delegates.knownDelegatesError).toBe(null);
		});

		it('reads nothing until something shows the list or names a delegate from it', async () => {
			mockKnownDelegatesUrl = 'https://delegates.example.com/list.json';

			const delegates = await load();
			await settled();

			expect(mockFetch).not.toHaveBeenCalled();
			expect(delegates.knownDelegates).toBe(null);
		});

		it('reads the list as the picker comes to show it', async () => {
			mockKnownDelegatesUrl = 'https://delegates.example.com/list.json';

			mockFetch.mockResolvedValueOnce({
				ok: true,
				json: () => Promise.resolve(mockKnownDelegatesData)
			});

			const delegates = await loadShown();

			// Wait for the read the showing started
			await vi.waitFor(() => {
				expect(delegates.knownDelegates).not.toBe(null);
			});

			expect(delegates.knownDelegates).toEqual(mockKnownDelegatesData);
		});
	});

	// Read once, as the picker comes to show it, when a list is configured
	describe('the known delegates list', () => {
		it('fetches and parses known delegates from URL', async () => {
			mockKnownDelegatesUrl = 'https://delegates.example.com/list.json';
			mockFetch.mockResolvedValueOnce({
				ok: true,
				json: () => Promise.resolve(mockKnownDelegatesData)
			});

			const delegates = await loadShown();
			await settled();

			expect(mockFetch).toHaveBeenCalledWith(mockKnownDelegatesUrl, {
				signal: expect.any(AbortSignal)
			});
			expect(delegates.knownDelegates).toEqual(mockKnownDelegatesData);
			expect(delegates.knownDelegatesLoading).toBe(false);
			expect(delegates.knownDelegatesError).toBe(null);
		});

		it('drops a group link that is not https and a strategy whose address is not one', async () => {
			mockKnownDelegatesUrl = 'https://delegates.example.com/list.json';
			mockFetch.mockResolvedValueOnce({
				ok: true,
				json: () =>
					Promise.resolve([
						{
							name: 'Evil',
							url: 'javascript:alert(document.cookie)',
							strategies: [
								{ name: 'Fine', address: DELEGATE_1, branches: ['ETH'] },
								{ name: 'Bad', address: 'not-an-address', branches: ['ETH'] },
								{ name: 'Worse', address: DELEGATE_2, branches: 'ETH' }
							]
						},
						{ name: 'No strategies', url: 'https://ok.example' },
						'junk'
					])
			});

			const delegates = await loadShown();
			await settled();

			expect(delegates.knownDelegatesError).toBe(null);
			expect(delegates.knownDelegates).toEqual([
				{
					name: 'Evil',
					url: undefined,
					strategies: [{ name: 'Fine', address: DELEGATE_1, branches: ['ETH'] }]
				}
			]);
			expect(delegates.getKnownDelegatesForBranch(0)).toEqual([
				{
					groupName: 'Evil',
					groupUrl: undefined,
					strategy: { name: 'Fine', address: DELEGATE_1, branches: ['ETH'] }
				}
			]);
		});

		it('sets null when URL is not configured', async () => {
			mockKnownDelegatesUrl = '';
			const delegates = await loadShown();
			await settled();

			expect(delegates.knownDelegates).toBe(null);
			expect(mockFetch).not.toHaveBeenCalled();
		});

		it('sets loading state during fetch', async () => {
			mockKnownDelegatesUrl = 'https://delegates.example.com/list.json';

			let resolveRequest: (value: unknown) => void;
			const promise = new Promise((resolve) => {
				resolveRequest = resolve;
			});
			mockFetch.mockReturnValueOnce(promise);

			const delegates = await loadShown();
			expect(delegates.knownDelegatesLoading).toBe(true);

			resolveRequest!({
				ok: true,
				json: () => Promise.resolve([])
			});
			await settled();

			expect(delegates.knownDelegatesLoading).toBe(false);
		});

		it('handles HTTP errors', async () => {
			mockKnownDelegatesUrl = 'https://delegates.example.com/list.json';
			mockFetch.mockResolvedValueOnce({
				ok: false,
				status: 404
			});

			const delegates = await loadShown();
			await settled();

			expect(delegates.knownDelegatesError).toBe('HTTP 404');
			expect(delegates.knownDelegates).toBe(null);
		});

		it('handles network errors', async () => {
			mockKnownDelegatesUrl = 'https://delegates.example.com/list.json';
			mockFetch.mockRejectedValueOnce(new Error('Network error'));

			const delegates = await loadShown();
			await settled();

			expect(delegates.knownDelegatesError).toBe('Network error');
			expect(delegates.knownDelegates).toBe(null);
		});

		// The error stayed until a reload: the list was read once, as the app loaded
		it('reads the list again as the picker opens after its read failed', async () => {
			mockKnownDelegatesUrl = 'https://delegates.example.com/list.json';
			mockFetch.mockRejectedValueOnce(new Error('Network error'));
			const delegates = await load();
			const close = await showList(delegates);
			await settled();
			expect(delegates.knownDelegatesError).toBe('Network error');
			close();
			await settled();

			mockFetch.mockResolvedValueOnce({
				ok: true,
				json: () => Promise.resolve(mockKnownDelegatesData)
			});
			await showList(delegates);
			await settled();

			expect(delegates.knownDelegatesError).toBe(null);
			expect(delegates.knownDelegates).not.toBeNull();
		});

		// A file an API serves, not the chain
		it('does not fetch the list again by the block while the picker stays open', async () => {
			vi.useFakeTimers();
			try {
				mockKnownDelegatesUrl = 'https://delegates.example.com/list.json';
				mockFetch.mockResolvedValue({
					ok: true,
					json: () => Promise.resolve(mockKnownDelegatesData)
				});
				const delegates = await load();
				await showList(delegates);
				await settled();
				expect(delegates.knownDelegates).not.toBeNull();

				await vi.advanceTimersByTimeAsync(3 * BLOCK_TIME_MS);

				expect(mockFetch).toHaveBeenCalledTimes(1);
			} finally {
				vi.useRealTimers();
			}
		});

		// A list of names: no transaction changes it
		it('does not fetch the list again after a transaction, whatever it changed', async () => {
			mockKnownDelegatesUrl = 'https://delegates.example.com/list.json';
			mockFetch.mockResolvedValue({
				ok: true,
				json: () => Promise.resolve(mockKnownDelegatesData)
			});
			const delegates = await load();
			await showList(delegates);
			await settled();
			expect(delegates.knownDelegates).not.toBeNull();
			const { invalidate } = await import('#lib/web3state/invalidation.js');

			await invalidate(['loans', 'branches']);
			await invalidate();

			expect(mockFetch).toHaveBeenCalledTimes(1);
		});

		it('reads nothing as the picker opens again once the list is held', async () => {
			mockKnownDelegatesUrl = 'https://delegates.example.com/list.json';
			mockFetch.mockResolvedValueOnce({
				ok: true,
				json: () => Promise.resolve(mockKnownDelegatesData)
			});
			const delegates = await load();
			const close = await showList(delegates);
			await settled();
			expect(delegates.knownDelegates).not.toBeNull();
			close();
			await settled();

			await showList(delegates);
			await settled();

			expect(mockFetch).toHaveBeenCalledTimes(1);
		});

		it('handles non-Error exceptions', async () => {
			mockKnownDelegatesUrl = 'https://delegates.example.com/list.json';
			mockFetch.mockRejectedValueOnce('string error');

			const delegates = await loadShown();
			await settled();

			expect(delegates.knownDelegatesError).toBe('Failed to fetch known delegates');
		});
	});

	describe('getKnownDelegatesForBranch', () => {
		it('filters delegates by branch symbol', async () => {
			mockKnownDelegatesUrl = 'https://delegates.example.com/list.json';
			mockFetch.mockResolvedValueOnce({
				ok: true,
				json: () => Promise.resolve(mockKnownDelegatesData)
			});

			const delegates = await loadShown();
			await settled();

			// ETH branch (0) - should have 2 strategies (Conservative and Aggressive)
			const ethDelegates = delegates.getKnownDelegatesForBranch(0);
			expect(ethDelegates).toHaveLength(2);
			expect(ethDelegates[0]!.strategy.name).toBe('Conservative');
			expect(ethDelegates[1]!.strategy.name).toBe('Aggressive');

			// WSTETH branch (1) - should have 1 strategy (Conservative)
			const wstethDelegates = delegates.getKnownDelegatesForBranch(1);
			expect(wstethDelegates).toHaveLength(1);
			expect(wstethDelegates[0]!.strategy.name).toBe('Conservative');

			// RETH branch (2) - should have 0 strategies
			const rethDelegates = delegates.getKnownDelegatesForBranch(2);
			expect(rethDelegates).toHaveLength(0);
		});

		it('excludes hidden strategies', async () => {
			mockKnownDelegatesUrl = 'https://delegates.example.com/list.json';
			mockFetch.mockResolvedValueOnce({
				ok: true,
				json: () => Promise.resolve(mockKnownDelegatesData)
			});

			const delegates = await loadShown();
			await settled();

			const ethDelegates = delegates.getKnownDelegatesForBranch(0);
			const hasHidden = ethDelegates.some((d) => d.strategy.name === 'Hidden Strategy');
			expect(hasHidden).toBe(false);
		});

		it('returns empty array when no known delegates', async () => {
			mockKnownDelegatesUrl = '';
			const delegates = await loadShown();

			const result = delegates.getKnownDelegatesForBranch(0);

			expect(result).toEqual([]);
		});

		it('includes group name and URL in results', async () => {
			mockKnownDelegatesUrl = 'https://delegates.example.com/list.json';
			mockFetch.mockResolvedValueOnce({
				ok: true,
				json: () => Promise.resolve(mockKnownDelegatesData)
			});

			const delegates = await loadShown();
			await settled();

			const ethDelegates = delegates.getKnownDelegatesForBranch(0);
			expect(ethDelegates[0]!.groupName).toBe('DeFi Protocol');
			expect(ethDelegates[0]!.groupUrl).toBe('https://defi.example.com');
		});

		it('handles case-insensitive branch matching', async () => {
			mockKnownDelegatesUrl = 'https://delegates.example.com/list.json';
			const mixedCaseData = [
				{
					name: 'Test',
					url: 'https://test.com',
					strategies: [
						{
							name: 'Mixed',
							address: DELEGATE_1,
							branches: ['eth', 'WstETH', 'RETH'] // Mixed case
						}
					]
				}
			];

			mockFetch.mockResolvedValueOnce({
				ok: true,
				json: () => Promise.resolve(mixedCaseData)
			});

			const delegates = await loadShown();
			await settled();

			// Should match all branches regardless of case
			expect(delegates.getKnownDelegatesForBranch(0)).toHaveLength(1);
			expect(delegates.getKnownDelegatesForBranch(1)).toHaveLength(1);
			expect(delegates.getKnownDelegatesForBranch(2)).toHaveLength(1);
		});
	});

	describe('getDelegateDisplayName', () => {
		it('returns formatted name for known delegate', async () => {
			mockKnownDelegatesUrl = 'https://delegates.example.com/list.json';
			mockFetch.mockResolvedValueOnce({
				ok: true,
				json: () => Promise.resolve(mockKnownDelegatesData)
			});

			const delegates = await loadShown();
			await settled();

			const name = delegates.getDelegateDisplayName(DELEGATE_1);
			expect(name).toBe('DeFi Protocol - Conservative');
		});

		it('returns undefined for unknown delegate', async () => {
			mockKnownDelegatesUrl = 'https://delegates.example.com/list.json';
			mockFetch.mockResolvedValueOnce({
				ok: true,
				json: () => Promise.resolve(mockKnownDelegatesData)
			});

			const delegates = await loadShown();
			await settled();

			const unknownAddress = '0x9999999999999999999999999999999999999999' as `0x${string}`;
			const name = delegates.getDelegateDisplayName(unknownAddress);
			expect(name).toBeUndefined();
		});

		it('returns undefined when no known delegates loaded', async () => {
			mockKnownDelegatesUrl = '';
			const delegates = await loadShown();

			const name = delegates.getDelegateDisplayName(DELEGATE_1);
			expect(name).toBeUndefined();
		});

		it('handles case-insensitive address matching', async () => {
			mockKnownDelegatesUrl = 'https://delegates.example.com/list.json';
			mockFetch.mockResolvedValueOnce({
				ok: true,
				json: () => Promise.resolve(mockKnownDelegatesData)
			});

			const delegates = await loadShown();
			await settled();

			// Test with uppercase
			const upperCaseAddress = DELEGATE_1.toUpperCase() as `0x${string}`;
			const name = delegates.getDelegateDisplayName(upperCaseAddress);
			expect(name).toBe('DeFi Protocol - Conservative');
		});

		it('returns group name only when strategy has no name', async () => {
			mockKnownDelegatesUrl = 'https://delegates.example.com/list.json';
			const dataWithNoName = [
				{
					name: 'Simple Protocol',
					url: 'https://simple.com',
					strategies: [
						{
							name: '', // Empty name
							address: DELEGATE_1,
							branches: ['ETH']
						}
					]
				}
			];

			mockFetch.mockResolvedValueOnce({
				ok: true,
				json: () => Promise.resolve(dataWithNoName)
			});

			const delegates = await loadShown();
			await settled();

			const name = delegates.getDelegateDisplayName(DELEGATE_1);
			expect(name).toBe('Simple Protocol');
		});
	});

	describe('readDelegates', () => {
		it('fetches delegate data from subgraph and constraints from chain', async () => {
			mockKnownDelegatesUrl = '';
			const delegates = await loadShown();

			// Mock subgraph response
			mockGraphqlRequest.mockResolvedValueOnce(mockBatchData);

			// Mock constraints
			mockReadContracts.mockResolvedValueOnce([
				{
					status: 'success',
					result: {
						minInterestRate: 5n * 10n ** 15n, // 0.5%
						maxInterestRate: 250n * 10n ** 16n, // 250%
						minInterestRateChangePeriod: 86400n // 1 day
					}
				}
			]);

			const result = await delegates.readDelegates(0, [DELEGATE_1]);

			expect(result).toHaveLength(1);
			expect(result[0]!.address).toBe(DELEGATE_1.toLowerCase());
			expect(result[0]!.interestRate).toBe(
				BigInt(mockBatchData.interestBatches[0]!.annualInterestRate)
			);
			expect(result[0]!.fee).toBeCloseTo(0.01, 5); // 1%
			expect(result[0]!.boldAmount).toBe(BigInt(mockBatchData.interestBatches[0]!.debt));
			expect(result[0]!.constraints.minInterestRate).toBe(5n * 10n ** 15n);
		});

		it('returns empty array for empty addresses', async () => {
			mockKnownDelegatesUrl = '';
			const delegates = await loadShown();

			const result = await delegates.readDelegates(0, []);

			expect(result).toEqual([]);
			expect(mockGraphqlRequest).not.toHaveBeenCalled();
		});

		it('falls back to RPC when subgraph fails', async () => {
			mockKnownDelegatesUrl = '';
			const delegates = await loadShown();

			// Subgraph fails
			mockGraphqlRequest.mockRejectedValueOnce(new Error('Subgraph error'));

			// RPC fallback succeeds
			mockReadContracts
				// First call: getLatestBatchData (fallback)
				.mockResolvedValueOnce([
					{
						status: 'success',
						result: {
							recordedDebt: BigInt(mockBatchData.interestBatches[0]!.debt),
							entireCollWithoutRedistribution: BigInt(mockBatchData.interestBatches[0]!.coll),
							annualInterestRate: BigInt(mockBatchData.interestBatches[0]!.annualInterestRate),
							annualManagementFee: BigInt(mockBatchData.interestBatches[0]!.annualManagementFee)
						}
					}
				])
				// Second call: getInterestBatchManager (constraints)
				.mockResolvedValueOnce([
					{
						status: 'success',
						result: {
							minInterestRate: 5n * 10n ** 15n,
							maxInterestRate: 250n * 10n ** 16n,
							minInterestRateChangePeriod: 86400n
						}
					}
				]);

			const result = await delegates.readDelegates(0, [DELEGATE_1]);

			expect(result).toHaveLength(1);
			expect(mockReadContracts).toHaveBeenCalledTimes(2);
		});

		it('uses known delegate name when available', async () => {
			mockKnownDelegatesUrl = 'https://delegates.example.com/list.json';
			// Load known delegates
			mockFetch.mockResolvedValueOnce({
				ok: true,
				json: () => Promise.resolve(mockKnownDelegatesData)
			});
			const delegates = await loadShown();
			await settled();

			// Mock batch and constraints
			mockGraphqlRequest.mockResolvedValueOnce(mockBatchData);
			mockReadContracts.mockResolvedValueOnce([
				{
					status: 'success',
					result: {
						minInterestRate: 5n * 10n ** 15n,
						maxInterestRate: 250n * 10n ** 16n,
						minInterestRateChangePeriod: 86400n
					}
				}
			]);

			const result = await delegates.readDelegates(0, [DELEGATE_1]);

			expect(result[0]!.name).toBe('DeFi Protocol - Conservative');
		});

		// The rate page names the loan's delegate with no picker open: read as
		// the app loaded, the list could land after the delegate and leave it
		// named by its address
		it('names a delegate from the list though nothing has shown the list, waiting for it', async () => {
			mockKnownDelegatesUrl = 'https://delegates.example.com/list.json';
			let landList!: (response: unknown) => void;
			mockFetch.mockReturnValueOnce(new Promise((resolve) => (landList = resolve)));
			const delegates = await load();
			mockGraphqlRequest.mockResolvedValueOnce(mockBatchData);
			mockReadContracts.mockResolvedValueOnce([
				{
					status: 'success',
					result: {
						minInterestRate: 5n * 10n ** 15n,
						maxInterestRate: 250n * 10n ** 16n,
						minInterestRateChangePeriod: 86400n
					}
				}
			]);

			const reading = delegates.readDelegates(0, [DELEGATE_1]);
			await settled();
			landList({ ok: true, json: () => Promise.resolve(mockKnownDelegatesData) });

			expect((await reading)[0]!.name).toBe('DeFi Protocol - Conservative');
		});

		it('names a delegate by its address when the list can’t be read', async () => {
			mockKnownDelegatesUrl = 'https://delegates.example.com/list.json';
			mockFetch.mockRejectedValueOnce(new Error('Network error'));
			const delegates = await load();
			mockGraphqlRequest.mockResolvedValueOnce(mockBatchData);
			mockReadContracts.mockResolvedValueOnce([
				{
					status: 'success',
					result: {
						minInterestRate: 5n * 10n ** 15n,
						maxInterestRate: 250n * 10n ** 16n,
						minInterestRateChangePeriod: 86400n
					}
				}
			]);

			const result = await delegates.readDelegates(0, [DELEGATE_1]);

			expect(result[0]!.name).toBe('0x1111…1111');
		});

		it('uses shortened address for unknown delegates', async () => {
			mockKnownDelegatesUrl = '';
			const delegates = await loadShown();

			mockGraphqlRequest.mockResolvedValueOnce(mockBatchData);
			mockReadContracts.mockResolvedValueOnce([
				{
					status: 'success',
					result: {
						minInterestRate: 5n * 10n ** 15n,
						maxInterestRate: 250n * 10n ** 16n,
						minInterestRateChangePeriod: 86400n
					}
				}
			]);

			const result = await delegates.readDelegates(0, [DELEGATE_1]);

			// Should be shortened address like "0x1111…1111"
			expect(result[0]!.name).toMatch(/^0x[a-f0-9]+…[a-f0-9]+$/i);
		});

		it('skips delegates without constraints', async () => {
			mockKnownDelegatesUrl = '';
			const delegates = await loadShown();

			mockGraphqlRequest.mockResolvedValueOnce(mockBatchData);
			// Constraints call fails for this delegate
			mockReadContracts.mockResolvedValueOnce([
				{
					status: 'failure',
					error: new Error('Not registered')
				}
			]);

			const result = await delegates.readDelegates(0, [DELEGATE_1]);

			// Should return empty since no constraints
			expect(result).toHaveLength(0);
		});
	});

	describe('readDelegate', () => {
		it('fetches a single delegate', async () => {
			mockKnownDelegatesUrl = '';
			const delegates = await loadShown();

			mockGraphqlRequest.mockResolvedValueOnce(mockBatchData);
			mockReadContracts.mockResolvedValueOnce([
				{
					status: 'success',
					result: {
						minInterestRate: 5n * 10n ** 15n,
						maxInterestRate: 250n * 10n ** 16n,
						minInterestRateChangePeriod: 86400n
					}
				}
			]);

			const result = await delegates.readDelegate(0, DELEGATE_1);

			expect(result).not.toBe(null);
			expect(result?.address).toBe(DELEGATE_1.toLowerCase());
		});

		it('returns null when delegate not found', async () => {
			mockKnownDelegatesUrl = '';
			const delegates = await loadShown();

			// Subgraph returns empty (no batch data)
			mockGraphqlRequest.mockResolvedValueOnce({ interestBatches: [] });
			// Constraints call still happens but with no matching data
			mockReadContracts.mockResolvedValueOnce([
				{ status: 'failure', error: new Error('Not found') }
			]);

			const result = await delegates.readDelegate(0, DELEGATE_1);

			expect(result).toBe(null);
		});
	});

	describe('edge cases', () => {
		it('handles multiple delegates in one fetch', async () => {
			mockKnownDelegatesUrl = '';
			const delegates = await loadShown();

			const multipleBatchData = {
				interestBatches: [
					{ ...mockBatchData.interestBatches[0] },
					{
						id: '0:0x2222222222222222222222222222222222222222',
						batchManager: DELEGATE_2,
						debt: '500000000000000000000000',
						coll: '250000000000000000000',
						annualInterestRate: '80000000000000000', // 8%
						annualManagementFee: '20000000000000000' // 2%
					}
				]
			};

			mockGraphqlRequest.mockResolvedValueOnce(multipleBatchData);
			mockReadContracts.mockResolvedValueOnce([
				{
					status: 'success',
					result: {
						minInterestRate: 5n * 10n ** 15n,
						maxInterestRate: 250n * 10n ** 16n,
						minInterestRateChangePeriod: 86400n
					}
				},
				{
					status: 'success',
					result: {
						minInterestRate: 10n * 10n ** 15n,
						maxInterestRate: 200n * 10n ** 16n,
						minInterestRateChangePeriod: 172800n
					}
				}
			]);

			const result = await delegates.readDelegates(0, [DELEGATE_1, DELEGATE_2]);

			expect(result).toHaveLength(2);
			expect(result[0]!.address).toBe(DELEGATE_1.toLowerCase());
			expect(result[1]!.address).toBe(DELEGATE_2.toLowerCase());
		});

		it('creates correct subgraph query IDs', async () => {
			mockKnownDelegatesUrl = '';
			const delegates = await loadShown();

			mockGraphqlRequest.mockResolvedValueOnce({ interestBatches: [] });
			// Constraints call with matching array length
			mockReadContracts.mockResolvedValueOnce([
				{ status: 'failure', error: new Error('Not found') }
			]);

			await delegates.readDelegates(1, [DELEGATE_1]);

			expect(mockGraphqlRequest).toHaveBeenCalledWith('INTEREST_BATCHES_QUERY', {
				ids: [`1:${DELEGATE_1.toLowerCase()}`]
			});
		});
	});
});

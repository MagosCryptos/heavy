import { describe, it, expect, beforeEach, vi, afterEach } from 'vitest';
import { BLOCK_TIME_MS } from '#lib/utils/timing.js';
import { settled } from '../mocks/settled.js';

// Who manages a batch, which the reader has its own tests for (batchManagers.test.ts)
vi.mock('#lib/internals/troves/batchManagers.js', () => ({
	readBatchManagers: async (_branchId: number, addresses: string[]) =>
		addresses.filter((address) => address === DELEGATE_1).map((address) => ({ address }))
}));

// Mock known delegates URL - controllable per test
let mockKnownDelegatesUrl = '';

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
		it('names a delegate as the list does', async () => {
			mockKnownDelegatesUrl = 'https://delegates.example.com/list.json';
			mockFetch.mockResolvedValueOnce({
				ok: true,
				json: () => Promise.resolve(mockKnownDelegatesData)
			});
			const delegates = await loadShown();
			await settled();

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

			const reading = delegates.readDelegates(0, [DELEGATE_1]);
			await settled();
			landList({ ok: true, json: () => Promise.resolve(mockKnownDelegatesData) });

			expect((await reading)[0]!.name).toBe('DeFi Protocol - Conservative');
		});

		it('names a delegate by its address when the list can’t be read, or none is configured', async () => {
			const unlisted = await load();
			expect((await unlisted.readDelegates(0, [DELEGATE_1]))[0]!.name).toBe('0x1111…1111');
			vi.resetModules();

			mockKnownDelegatesUrl = 'https://delegates.example.com/list.json';
			mockFetch.mockRejectedValueOnce(new Error('Network error'));
			const delegates = await load();
			expect((await delegates.readDelegates(0, [DELEGATE_1]))[0]!.name).toBe('0x1111…1111');
		});
	});

	describe('readDelegate', () => {
		it('reads one delegate, and nothing for an address that is none', async () => {
			const delegates = await load();

			expect(await delegates.readDelegate(0, DELEGATE_1)).toMatchObject({ address: DELEGATE_1 });
			expect(await delegates.readDelegate(0, DELEGATE_2)).toBeNull();
		});
	});
});

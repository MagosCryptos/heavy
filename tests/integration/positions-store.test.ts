import { describe, it, expect, beforeEach, vi, afterEach } from 'vitest';

// Mock readContracts from wagmi
const mockReadContracts = vi.fn();

vi.mock('@wagmi/core', () => ({
	readContracts: (...args: unknown[]) => mockReadContracts(...args)
}));

// Mock wallet store with controllable address
let mockWalletAddress: `0x${string}` | undefined = undefined;

vi.mock('#lib/stores/account/wallet.svelte.js', () => ({
	wallet: {
		get address() {
			return mockWalletAddress;
		}
	}
}));

// Mock web3 module
vi.mock('#lib/internals/web3/index.js', () => ({
	CHAIN_CONFIG: { id: 1, name: 'Ethereum' },
	wagmiConfig: {},
	getBranchContract: vi.fn((branchId: number, contractName: string) => ({
		abi: [],
		address: `0x${branchId}${contractName}` as `0x${string}`
	})),
	BRANCHES: [
		{ id: 0, symbol: 'ETH', name: 'Wrapped ETH' },
		{ id: 1, symbol: 'WSTETH', name: 'Wrapped stETH' },
		{ id: 2, symbol: 'RETH', name: 'Rocket Pool ETH' }
	]
}));

// Helper to create mock contract results
function createMockContractResults(
	deposit: bigint,
	collGain: bigint,
	yieldGain: bigint,
	stashedColl: bigint = 0n,
	// Defaults to the compounded deposit: for an untouched position the recorded
	// initialValue and the compounded value agree. They diverge once
	// liquidations compound the deposit down (see the depleted-deposit test).
	initialDeposit: bigint = deposit
): { result: bigint; status: 'success' }[] {
	return [
		{ result: deposit, status: 'success' },
		{ result: collGain, status: 'success' },
		{ result: yieldGain, status: 'success' },
		{ result: stashedColl, status: 'success' },
		{ result: initialDeposit, status: 'success' }
	];
}

// Helper to create failed contract results
function createFailedContractResults(): { result: undefined; status: 'failure'; error: Error }[] {
	return Array.from({ length: 5 }, () => ({
		result: undefined,
		status: 'failure' as const,
		error: new Error('Contract call failed')
	}));
}

describe('PositionsStore Integration', () => {
	beforeEach(async () => {
		vi.clearAllMocks();
		mockWalletAddress = undefined;
		// Reset the module to get a fresh store instance
		vi.resetModules();
	});

	afterEach(() => {
		mockWalletAddress = undefined;
	});

	describe('initialization', () => {
		it('starts with empty state', async () => {
			const { positions } = await import('#lib/stores/account/positions.svelte.js');

			expect(positions.earnPositions).toEqual([]);
			expect(positions.earnLoading).toBe(false);
			expect(positions.earnError).toBe(null);
		});
	});

	describe('fetchEarnPositions', () => {
		it('clears positions when wallet is not connected', async () => {
			mockWalletAddress = undefined;
			const { positions } = await import('#lib/stores/account/positions.svelte.js');

			await positions.fetchEarnPositions();

			expect(positions.earnPositions).toEqual([]);
			expect(mockReadContracts).not.toHaveBeenCalled();
		});

		it('drops the positions it holds when the wallet has disconnected since', async () => {
			mockWalletAddress = '0x1234567890abcdef1234567890abcdef12345678';
			const { positions } = await import('#lib/stores/account/positions.svelte.js');
			mockReadContracts.mockResolvedValue(createMockContractResults(5n, 0n, 0n));
			await positions.fetchEarnPositions();
			expect(positions.earnPositions).toHaveLength(3);

			mockWalletAddress = undefined;
			await positions.fetchEarnPositions();

			expect(positions.earnPositions).toEqual([]);
		});

		it('fetches positions for all 3 branches in parallel', async () => {
			mockWalletAddress = '0x1234567890abcdef1234567890abcdef12345678';
			const { positions } = await import('#lib/stores/account/positions.svelte.js');

			// Mock readContracts to return data for each branch
			mockReadContracts
				.mockResolvedValueOnce(
					createMockContractResults(1000n * 10n ** 18n, 50n * 10n ** 18n, 25n * 10n ** 18n)
				) // ETH
				.mockResolvedValueOnce(
					createMockContractResults(2000n * 10n ** 18n, 100n * 10n ** 18n, 50n * 10n ** 18n)
				) // WSTETH
				.mockResolvedValueOnce(
					createMockContractResults(500n * 10n ** 18n, 20n * 10n ** 18n, 10n * 10n ** 18n)
				); // RETH

			await positions.fetchEarnPositions();

			// Should have called readContracts 3 times (once per branch)
			expect(mockReadContracts).toHaveBeenCalledTimes(3);

			// Should have 3 positions
			expect(positions.earnPositions).toHaveLength(3);

			// Verify ETH position
			const ethPosition = positions.earnPositions.find((p) => p.symbol === 'ETH');
			expect(ethPosition).toBeDefined();
			expect(ethPosition?.branchId).toBe(0);
			expect(ethPosition?.deposit).toBe(1000n * 10n ** 18n);
			expect(ethPosition?.collGain).toBe(50n * 10n ** 18n);
			expect(ethPosition?.yieldGain).toBe(25n * 10n ** 18n);

			// Verify WSTETH position
			const wstethPosition = positions.earnPositions.find((p) => p.symbol === 'WSTETH');
			expect(wstethPosition).toBeDefined();
			expect(wstethPosition?.branchId).toBe(1);
			expect(wstethPosition?.deposit).toBe(2000n * 10n ** 18n);

			// Verify RETH position
			const rethPosition = positions.earnPositions.find((p) => p.symbol === 'RETH');
			expect(rethPosition).toBeDefined();
			expect(rethPosition?.branchId).toBe(2);
			expect(rethPosition?.deposit).toBe(500n * 10n ** 18n);
		});

		it('calls correct StabilityPool contract functions', async () => {
			mockWalletAddress = '0xabcdef1234567890abcdef1234567890abcdef12';
			const { positions } = await import('#lib/stores/account/positions.svelte.js');

			mockReadContracts.mockResolvedValue(createMockContractResults(0n, 0n, 0n));

			await positions.fetchEarnPositions();

			// Check first call structure (ETH branch)
			const firstCall = mockReadContracts.mock.calls[0]![1];
			expect(firstCall.contracts).toHaveLength(5);

			// Verify the function names being called
			expect(firstCall.contracts[0].functionName).toBe('getCompoundedBoldDeposit');
			expect(firstCall.contracts[1].functionName).toBe('getDepositorCollGain');
			expect(firstCall.contracts[2].functionName).toBe('getDepositorYieldGainWithPending');
			expect(firstCall.contracts[3].functionName).toBe('stashedColl');
			expect(firstCall.contracts[4].functionName).toBe('deposits');

			// Verify the address argument
			expect(firstCall.contracts[0].args).toEqual([mockWalletAddress]);
			expect(firstCall.contracts[1].args).toEqual([mockWalletAddress]);
			expect(firstCall.contracts[2].args).toEqual([mockWalletAddress]);
		});

		// A's reads landing after B's showed A's deposits for B
		it('ignores an earlier account’s reads that land after the current one’s', async () => {
			const A = '0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';
			const B = '0xbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb';
			const { positions } = await import('#lib/stores/account/positions.svelte.js');

			const pendingA: (() => void)[] = [];
			mockReadContracts.mockImplementation(
				(_config, { contracts }: { contracts: { args: unknown[] }[] }) =>
					contracts[0]!.args[0] === A
						? new Promise((resolve) =>
								pendingA.push(() => resolve(createMockContractResults(111n, 0n, 0n)))
							)
						: Promise.resolve(createMockContractResults(222n, 0n, 0n))
			);

			mockWalletAddress = A;
			const fetchA = positions.fetchEarnPositions();
			mockWalletAddress = B;
			await positions.fetchEarnPositions();
			pendingA.forEach((release) => release());
			await fetchA;

			expect(positions.getEarnPosition('ETH')?.deposit).toBe(222n);
		});

		it('sets loading state during fetch', async () => {
			mockWalletAddress = '0x1234567890abcdef1234567890abcdef12345678';
			const { positions } = await import('#lib/stores/account/positions.svelte.js');

			let resolveFirst: (value: unknown) => void;
			const firstPromise = new Promise((resolve) => {
				resolveFirst = resolve;
			});
			mockReadContracts.mockReturnValueOnce(firstPromise);
			mockReadContracts.mockResolvedValue(createMockContractResults(0n, 0n, 0n));

			const fetchPromise = positions.fetchEarnPositions();

			// Loading should be true while fetching
			expect(positions.earnLoading).toBe(true);

			// Resolve the promise
			resolveFirst!(createMockContractResults(0n, 0n, 0n));
			await fetchPromise;

			// Loading should be false after fetch completes
			expect(positions.earnLoading).toBe(false);
		});

		it('handles contract call errors gracefully', async () => {
			mockWalletAddress = '0x1234567890abcdef1234567890abcdef12345678';
			const { positions } = await import('#lib/stores/account/positions.svelte.js');

			const error = new Error('RPC connection failed');
			mockReadContracts.mockRejectedValueOnce(error);

			await positions.fetchEarnPositions();

			expect(positions.earnError).toEqual(error);
			expect(positions.earnLoading).toBe(false);
			expect(positions.earnPositions).toEqual([]);
		});

		// A failed read became 0n: a zero gain on screen, and a zero
		// initialValue, which picks claimAllCollGains for a live deposit
		it('reports a partial failure and keeps the last good positions', async () => {
			mockWalletAddress = '0x1234567890abcdef1234567890abcdef12345678';
			const { positions } = await import('#lib/stores/account/positions.svelte.js');

			mockReadContracts.mockResolvedValue(createMockContractResults(1000n, 300n, 500n));
			await positions.fetchEarnPositions();

			mockReadContracts
				.mockResolvedValueOnce([
					{ result: 1000n, status: 'success' },
					{ result: undefined, status: 'failure', error: new Error('Failed') },
					{ result: 500n, status: 'success' },
					{ result: 0n, status: 'success' },
					{ result: 1000n, status: 'success' }
				])
				.mockResolvedValueOnce(createMockContractResults(0n, 0n, 0n))
				.mockResolvedValueOnce(createMockContractResults(0n, 0n, 0n));
			await positions.fetchEarnPositions();

			expect(positions.earnError?.message).toBe('Failed to read ETH stability pool deposit');
			expect(positions.getEarnPosition('ETH')?.collGain).toBe(300n);
		});

		it('includes stashed collateral in the claimable collGain', async () => {
			mockWalletAddress = '0x1234567890abcdef1234567890abcdef12345678';
			const { positions } = await import('#lib/stores/account/positions.svelte.js');

			// After a compound, the pending gain moves into stashedColl —
			// claimable collateral is the sum of both
			mockReadContracts
				.mockResolvedValueOnce(createMockContractResults(1000n, 0n, 0n, 500n))
				.mockResolvedValueOnce(createMockContractResults(0n, 200n, 0n, 300n))
				.mockResolvedValueOnce(createMockContractResults(0n, 0n, 0n));

			await positions.fetchEarnPositions();

			expect(positions.earnPositions[0]!.collGain).toBe(500n);
			expect(positions.earnPositions[1]!.collGain).toBe(500n);
			expect(positions.earnPositions[2]!.collGain).toBe(0n);
		});

		it('clears previous error on successful fetch', async () => {
			mockWalletAddress = '0x1234567890abcdef1234567890abcdef12345678';
			const { positions } = await import('#lib/stores/account/positions.svelte.js');

			// First fetch fails
			mockReadContracts.mockRejectedValueOnce(new Error('Network error'));
			await positions.fetchEarnPositions();
			expect(positions.earnError).not.toBe(null);

			// Second fetch succeeds
			mockReadContracts.mockResolvedValue(createMockContractResults(0n, 0n, 0n));
			await positions.fetchEarnPositions();

			expect(positions.earnError).toBe(null);
		});
	});

	describe('getEarnPosition', () => {
		it('returns position for existing symbol', async () => {
			mockWalletAddress = '0x1234567890abcdef1234567890abcdef12345678';
			const { positions } = await import('#lib/stores/account/positions.svelte.js');

			mockReadContracts
				.mockResolvedValueOnce(createMockContractResults(1000n, 50n, 25n))
				.mockResolvedValueOnce(createMockContractResults(2000n, 100n, 50n))
				.mockResolvedValueOnce(createMockContractResults(500n, 20n, 10n));

			await positions.fetchEarnPositions();

			const wstethPosition = positions.getEarnPosition('WSTETH');
			expect(wstethPosition).toBeDefined();
			expect(wstethPosition?.symbol).toBe('WSTETH');
			expect(wstethPosition?.deposit).toBe(2000n);
		});

		it('returns undefined for non-existent symbol before fetch', async () => {
			const { positions } = await import('#lib/stores/account/positions.svelte.js');

			const position = positions.getEarnPosition('ETH');
			expect(position).toBeUndefined();
		});
	});

	describe('clear', () => {
		it('resets all state to initial values', async () => {
			mockWalletAddress = '0x1234567890abcdef1234567890abcdef12345678';
			const { positions } = await import('#lib/stores/account/positions.svelte.js');

			// First, populate with data
			mockReadContracts.mockResolvedValue(createMockContractResults(1000n, 50n, 25n));
			await positions.fetchEarnPositions();
			expect(positions.earnPositions).toHaveLength(3);

			// Then clear
			positions.clear();

			expect(positions.earnPositions).toEqual([]);
			expect(positions.earnError).toBe(null);
		});
	});

	describe('contract integration', () => {
		it('uses allowFailure: true for resilient fetching', async () => {
			mockWalletAddress = '0x1234567890abcdef1234567890abcdef12345678';
			const { positions } = await import('#lib/stores/account/positions.svelte.js');

			mockReadContracts.mockResolvedValue(createMockContractResults(0n, 0n, 0n));

			await positions.fetchEarnPositions();

			// Verify allowFailure is set to true
			const callArgs = mockReadContracts.mock.calls[0]![1];
			expect(callArgs.allowFailure).toBe(true);
		});

		it('passes wagmiConfig to readContracts', async () => {
			mockWalletAddress = '0x1234567890abcdef1234567890abcdef12345678';
			const { positions } = await import('#lib/stores/account/positions.svelte.js');

			mockReadContracts.mockResolvedValue(createMockContractResults(0n, 0n, 0n));

			await positions.fetchEarnPositions();

			// First argument should be the config
			const callConfig = mockReadContracts.mock.calls[0]![0];
			expect(callConfig).toBeDefined();
		});
	});

	describe('depleted deposits', () => {
		it('reports a zero compounded deposit alongside its non-zero recorded value', async () => {
			// Liquidations compound a deposit down and it can round to zero while
			// deposits[user].initialValue stays positive. The StabilityPool gates
			// on initialValue: withdrawFromSP needs it non-zero, claimAllCollGains
			// needs it zero — so a caller choosing between them must read this,
			// and reading the compounded figure picks the reverting one.
			mockWalletAddress = '0x1234567890abcdef1234567890abcdef12345678';
			const { positions } = await import('#lib/stores/account/positions.svelte.js');

			mockReadContracts.mockResolvedValue(
				createMockContractResults(0n, 5n * 10n ** 17n, 0n, 0n, 1000n * 10n ** 18n)
			);

			await positions.fetchEarnPositions();

			const position = positions.getEarnPosition('ETH');
			expect(position?.deposit).toBe(0n);
			expect(position?.initialDeposit).toBe(1000n * 10n ** 18n);
		});

		it('has no position, rather than a zero one, when the read fails', async () => {
			mockWalletAddress = '0x1234567890abcdef1234567890abcdef12345678';
			const { positions } = await import('#lib/stores/account/positions.svelte.js');

			mockReadContracts.mockResolvedValue(createFailedContractResults());

			await positions.fetchEarnPositions();

			expect(positions.getEarnPosition('ETH')).toBeUndefined();
			expect(positions.earnError).toBeInstanceOf(Error);
		});
	});

	describe('edge cases', () => {
		it('handles very large bigint values correctly', async () => {
			mockWalletAddress = '0x1234567890abcdef1234567890abcdef12345678';
			const { positions } = await import('#lib/stores/account/positions.svelte.js');

			const largeValue = BigInt('999999999999999999999999999999'); // ~1e30

			mockReadContracts.mockResolvedValue(
				createMockContractResults(largeValue, largeValue, largeValue)
			);

			await positions.fetchEarnPositions();

			expect(positions.earnPositions[0]!.deposit).toBe(largeValue);
		});

		it('handles rapid successive calls', async () => {
			mockWalletAddress = '0x1234567890abcdef1234567890abcdef12345678';
			const { positions } = await import('#lib/stores/account/positions.svelte.js');

			mockReadContracts.mockResolvedValue(createMockContractResults(100n, 0n, 0n));

			// Fire multiple fetches rapidly
			const promises = [
				positions.fetchEarnPositions(),
				positions.fetchEarnPositions(),
				positions.fetchEarnPositions()
			];

			await Promise.all(promises);

			// Should complete without errors
			expect(positions.earnLoading).toBe(false);
			expect(positions.earnError).toBe(null);
		});

		it('wraps non-Error exceptions in Error object', async () => {
			mockWalletAddress = '0x1234567890abcdef1234567890abcdef12345678';
			const { positions } = await import('#lib/stores/account/positions.svelte.js');

			// Throw a non-Error value
			mockReadContracts.mockRejectedValueOnce('string error');

			await positions.fetchEarnPositions();

			expect(positions.earnError).toBeInstanceOf(Error);
			expect(positions.earnError?.message).toBe('Failed to fetch earn positions');
		});
	});

	describe('watchEarnPositions', () => {
		const ADDRESS = '0x1234567890abcdef1234567890abcdef12345678' as const;

		beforeEach(() => {
			vi.useFakeTimers();
		});

		afterEach(() => {
			vi.useRealTimers();
		});

		it('reads the deposits again once a block while watched, and not after the stop', async () => {
			mockWalletAddress = ADDRESS;
			const { positions } = await import('#lib/stores/account/positions.svelte.js');
			const { BLOCK_TIME_MS } = await import('#lib/utils/timing.js');
			mockReadContracts.mockResolvedValue(createMockContractResults(100n, 0n, 0n));
			await positions.fetchEarnPositions();
			const stop = positions.watchEarnPositions();

			// A liquidation halves the deposit and pays it collateral, by someone else's transaction
			mockReadContracts.mockResolvedValue(createMockContractResults(50n, 7n, 0n));
			await vi.advanceTimersByTimeAsync(BLOCK_TIME_MS - 1);
			expect(positions.getEarnPosition('ETH')?.deposit).toBe(100n);
			await vi.advanceTimersByTimeAsync(1);
			expect(positions.getEarnPosition('ETH')?.deposit).toBe(50n);
			expect(positions.getEarnPosition('ETH')?.collGain).toBe(7n);

			stop();
			mockReadContracts.mockClear();
			await vi.advanceTimersByTimeAsync(5 * BLOCK_TIME_MS);
			expect(mockReadContracts).not.toHaveBeenCalled();
		});

		// The dashboard shows a spinner for the deposits while they load: a poll
		// that counted as loading swapped its cards for it every block
		it('is not loading while a watch reads again the deposits it shows', async () => {
			mockWalletAddress = ADDRESS;
			const { positions } = await import('#lib/stores/account/positions.svelte.js');
			const { BLOCK_TIME_MS } = await import('#lib/utils/timing.js');
			mockReadContracts.mockResolvedValue(createMockContractResults(100n, 0n, 0n));
			await positions.fetchEarnPositions();
			const stop = positions.watchEarnPositions();

			// The next read is slow to land
			mockReadContracts.mockClear();
			mockReadContracts.mockImplementation(() => new Promise(() => {}));
			await vi.advanceTimersByTimeAsync(BLOCK_TIME_MS);

			expect(mockReadContracts).toHaveBeenCalled();
			expect(positions.earnLoading).toBe(false);
			expect(positions.getEarnPosition('ETH')?.deposit).toBe(100n);
			stop();
		});

		// Read again each block, a failing read cleared its failure while it ran:
		// the alert went, and a spinner stood in for the deposits, every block
		it('keeps a failure, and is not loading, while a watch reads again', async () => {
			mockWalletAddress = ADDRESS;
			const { positions } = await import('#lib/stores/account/positions.svelte.js');
			const { BLOCK_TIME_MS } = await import('#lib/utils/timing.js');
			mockReadContracts.mockRejectedValue(new Error('RPC down'));
			await positions.fetchEarnPositions();
			expect(positions.earnError?.message).toBe('RPC down');
			const stop = positions.watchEarnPositions();

			mockReadContracts.mockClear();
			mockReadContracts.mockImplementation(() => new Promise(() => {}));
			await vi.advanceTimersByTimeAsync(BLOCK_TIME_MS);

			expect(mockReadContracts).toHaveBeenCalled();
			expect(positions.earnError?.message).toBe('RPC down');
			expect(positions.earnLoading).toBe(false);
			stop();
		});

		it('reads nothing while no account has been fetched', async () => {
			mockWalletAddress = ADDRESS;
			const { positions } = await import('#lib/stores/account/positions.svelte.js');
			const { BLOCK_TIME_MS } = await import('#lib/utils/timing.js');

			const stop = positions.watchEarnPositions();
			await vi.advanceTimersByTimeAsync(3 * BLOCK_TIME_MS);

			expect(mockReadContracts).not.toHaveBeenCalled();
			stop();
		});
	});

	describe('invalidation', () => {
		const ADDRESS = '0x1234567890abcdef1234567890abcdef12345678' as const;

		it('reads the deposits again when a transaction changes them', async () => {
			mockWalletAddress = ADDRESS;
			const { positions } = await import('#lib/stores/account/positions.svelte.js');
			const { invalidate } = await import('#lib/query/invalidation.js');
			mockReadContracts.mockResolvedValue(createMockContractResults(100n, 0n, 0n));
			await positions.fetchEarnPositions();

			mockReadContracts.mockResolvedValue(createMockContractResults(250n, 0n, 0n));
			await invalidate(['earn']);

			expect(positions.getEarnPosition('ETH')?.deposit).toBe(250n);
		});

		it('reads nothing when the deposits were never read', async () => {
			mockWalletAddress = ADDRESS;
			await import('#lib/stores/account/positions.svelte.js');
			const { invalidate } = await import('#lib/query/invalidation.js');

			await invalidate(['earn']);

			expect(mockReadContracts).not.toHaveBeenCalled();
		});

		it('leaves the deposits when another kind of data changes', async () => {
			mockWalletAddress = ADDRESS;
			const { positions } = await import('#lib/stores/account/positions.svelte.js');
			const { invalidate } = await import('#lib/query/invalidation.js');
			mockReadContracts.mockResolvedValue(createMockContractResults(100n, 0n, 0n));
			await positions.fetchEarnPositions();
			mockReadContracts.mockClear();

			await invalidate(['loans', 'balances']);

			expect(mockReadContracts).not.toHaveBeenCalled();
		});
	});
});

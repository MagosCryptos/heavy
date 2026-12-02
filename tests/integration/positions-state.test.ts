import { describe, it, expect, beforeEach, vi, afterEach } from 'vitest';
import { settled } from '../mocks/settled.js';

// Mock readContracts from wagmi
const mockReadContracts = vi.fn();

vi.mock('@wagmi/core', () => ({
	getBlockNumber: async () => 1n,
	getBlock: async () => ({
		number: 1n,
		hash: '0x0000000000000000000000000000000000000000000000000000000000000001'
	}),
	getClient: () => undefined,
	readContracts: (...args: unknown[]) => mockReadContracts(...args)
}));

// The wallet state object, with an address the state object's source tracks: made after
// each reset of the modules, with the Svelte the state object is loaded with
let wallet: { address: `0x${string}` | undefined };

vi.mock('#lib/state/account/wallet.svelte.js', () => ({
	wallet: {
		get address() {
			return wallet.address;
		}
	}
}));

/** The state object, and a page that shows its deposits until the stop `shown` returns */
async function load() {
	const { positions } = await import('#lib/state/earn/positions.svelte.js');
	const { show } = await import('#lib/web3state/testing.svelte.js');
	const { flushSync } = await import('svelte');
	return {
		positions,
		flushSync,
		shown() {
			const stop = show(() => positions.earnPositions);
			stops.push(stop);
			return stop;
		}
	};
}
const stops: (() => void)[] = [];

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

describe('positions', () => {
	beforeEach(async () => {
		vi.clearAllMocks();
		// Reset the module to get a fresh state object instance
		vi.resetModules();
		const { createReactiveState } = await import('../mocks/reactiveState.svelte.js');
		wallet = createReactiveState<{ address: `0x${string}` | undefined }>({ address: undefined });
	});

	afterEach(() => {
		stops.splice(0).forEach((stop) => stop());
	});

	describe('initialization', () => {
		it('starts with empty state', async () => {
			const { positions } = await import('#lib/state/earn/positions.svelte.js');

			expect(positions.earnPositions).toEqual([]);
			expect(positions.earnLoading).toBe(false);
			expect(positions.earnError).toBe(null);
		});
	});

	describe('refresh', () => {
		it('clears positions when wallet is not connected', async () => {
			wallet.address = undefined;
			const { positions } = await import('#lib/state/earn/positions.svelte.js');

			positions.refresh();
			await settled();

			expect(positions.earnPositions).toEqual([]);
			expect(mockReadContracts).not.toHaveBeenCalled();
		});

		it('fetches positions for all 3 branches in parallel', async () => {
			wallet.address = '0x1234567890abcdef1234567890abcdef12345678';
			const { positions } = await import('#lib/state/earn/positions.svelte.js');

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

			positions.refresh();
			await settled();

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
			wallet.address = '0xabcdef1234567890abcdef1234567890abcdef12';
			const { positions } = await import('#lib/state/earn/positions.svelte.js');

			mockReadContracts.mockResolvedValue(createMockContractResults(0n, 0n, 0n));

			positions.refresh();
			await settled();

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
			expect(firstCall.contracts[0].args).toEqual([wallet.address]);
			expect(firstCall.contracts[1].args).toEqual([wallet.address]);
			expect(firstCall.contracts[2].args).toEqual([wallet.address]);
		});

		it('sets loading state during fetch', async () => {
			wallet.address = '0x1234567890abcdef1234567890abcdef12345678';
			const { positions } = await import('#lib/state/earn/positions.svelte.js');

			let resolveFirst: (value: unknown) => void;
			const firstPromise = new Promise((resolve) => {
				resolveFirst = resolve;
			});
			mockReadContracts.mockReturnValueOnce(firstPromise);
			mockReadContracts.mockResolvedValue(createMockContractResults(0n, 0n, 0n));

			positions.refresh();

			// Loading should be true while fetching
			expect(positions.earnLoading).toBe(true);

			// Resolve the promise
			resolveFirst!(createMockContractResults(0n, 0n, 0n));
			await settled();

			// Loading should be false after fetch completes
			expect(positions.earnLoading).toBe(false);
		});

		it('handles contract call errors gracefully', async () => {
			wallet.address = '0x1234567890abcdef1234567890abcdef12345678';
			const { positions } = await import('#lib/state/earn/positions.svelte.js');

			const error = new Error('RPC connection failed');
			mockReadContracts.mockRejectedValueOnce(error);

			positions.refresh();
			await settled();

			expect(positions.earnError).toEqual(error);
			expect(positions.earnLoading).toBe(false);
			expect(positions.earnPositions).toEqual([]);
		});

		// A failed read became 0n: a zero gain on screen, and a zero
		// initialValue, which picks claimAllCollGains for a live deposit
		it('reports a partial failure and keeps the last good positions', async () => {
			wallet.address = '0x1234567890abcdef1234567890abcdef12345678';
			const { positions } = await import('#lib/state/earn/positions.svelte.js');

			mockReadContracts.mockResolvedValue(createMockContractResults(1000n, 300n, 500n));
			positions.refresh();
			await settled();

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
			positions.refresh();
			await settled();

			expect(positions.earnError?.message).toBe('Failed to read ETH stability pool deposit');
			expect(positions.getEarnPosition('ETH')?.collGain).toBe(300n);
		});

		it('includes stashed collateral in the claimable collGain', async () => {
			wallet.address = '0x1234567890abcdef1234567890abcdef12345678';
			const { positions } = await import('#lib/state/earn/positions.svelte.js');

			// After a compound, the pending gain moves into stashedColl —
			// claimable collateral is the sum of both
			mockReadContracts
				.mockResolvedValueOnce(createMockContractResults(1000n, 0n, 0n, 500n))
				.mockResolvedValueOnce(createMockContractResults(0n, 200n, 0n, 300n))
				.mockResolvedValueOnce(createMockContractResults(0n, 0n, 0n));

			positions.refresh();
			await settled();

			expect(positions.earnPositions[0]!.collGain).toBe(500n);
			expect(positions.earnPositions[1]!.collGain).toBe(500n);
			expect(positions.earnPositions[2]!.collGain).toBe(0n);
		});

		it('clears previous error on successful fetch', async () => {
			wallet.address = '0x1234567890abcdef1234567890abcdef12345678';
			const { positions } = await import('#lib/state/earn/positions.svelte.js');

			// First fetch fails
			mockReadContracts.mockRejectedValueOnce(new Error('Network error'));
			positions.refresh();
			await settled();
			expect(positions.earnError).not.toBe(null);

			// Second fetch succeeds
			mockReadContracts.mockResolvedValue(createMockContractResults(0n, 0n, 0n));
			positions.refresh();
			await settled();

			expect(positions.earnError).toBe(null);
		});
	});

	describe('getEarnPosition', () => {
		it('returns position for existing symbol', async () => {
			wallet.address = '0x1234567890abcdef1234567890abcdef12345678';
			const { positions } = await import('#lib/state/earn/positions.svelte.js');

			mockReadContracts
				.mockResolvedValueOnce(createMockContractResults(1000n, 50n, 25n))
				.mockResolvedValueOnce(createMockContractResults(2000n, 100n, 50n))
				.mockResolvedValueOnce(createMockContractResults(500n, 20n, 10n));

			positions.refresh();
			await settled();

			const wstethPosition = positions.getEarnPosition('WSTETH');
			expect(wstethPosition).toBeDefined();
			expect(wstethPosition?.symbol).toBe('WSTETH');
			expect(wstethPosition?.deposit).toBe(2000n);
		});

		it('returns undefined for non-existent symbol before fetch', async () => {
			const { positions } = await import('#lib/state/earn/positions.svelte.js');

			const position = positions.getEarnPosition('ETH');
			expect(position).toBeUndefined();
		});
	});

	describe('contract integration', () => {
		it('uses allowFailure: true for resilient fetching', async () => {
			wallet.address = '0x1234567890abcdef1234567890abcdef12345678';
			const { positions } = await import('#lib/state/earn/positions.svelte.js');

			mockReadContracts.mockResolvedValue(createMockContractResults(0n, 0n, 0n));

			positions.refresh();
			await settled();

			// Verify allowFailure is set to true
			const callArgs = mockReadContracts.mock.calls[0]![1];
			expect(callArgs.allowFailure).toBe(true);
		});

		it('passes wagmiConfig to readContracts', async () => {
			wallet.address = '0x1234567890abcdef1234567890abcdef12345678';
			const { positions } = await import('#lib/state/earn/positions.svelte.js');

			mockReadContracts.mockResolvedValue(createMockContractResults(0n, 0n, 0n));

			positions.refresh();
			await settled();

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
			wallet.address = '0x1234567890abcdef1234567890abcdef12345678';
			const { positions } = await import('#lib/state/earn/positions.svelte.js');

			mockReadContracts.mockResolvedValue(
				createMockContractResults(0n, 5n * 10n ** 17n, 0n, 0n, 1000n * 10n ** 18n)
			);

			positions.refresh();
			await settled();

			const position = positions.getEarnPosition('ETH');
			expect(position?.deposit).toBe(0n);
			expect(position?.initialDeposit).toBe(1000n * 10n ** 18n);
		});

		it('has no position, rather than a zero one, when the read fails', async () => {
			wallet.address = '0x1234567890abcdef1234567890abcdef12345678';
			const { positions } = await import('#lib/state/earn/positions.svelte.js');

			mockReadContracts.mockResolvedValue(createFailedContractResults());

			positions.refresh();
			await settled();

			expect(positions.getEarnPosition('ETH')).toBeUndefined();
			expect(positions.earnError).toBeInstanceOf(Error);
		});
	});

	describe('edge cases', () => {
		it('handles very large bigint values correctly', async () => {
			wallet.address = '0x1234567890abcdef1234567890abcdef12345678';
			const { positions } = await import('#lib/state/earn/positions.svelte.js');

			const largeValue = BigInt('999999999999999999999999999999'); // ~1e30

			mockReadContracts.mockResolvedValue(
				createMockContractResults(largeValue, largeValue, largeValue)
			);

			positions.refresh();
			await settled();

			expect(positions.earnPositions[0]!.deposit).toBe(largeValue);
		});

		it('handles rapid successive calls', async () => {
			wallet.address = '0x1234567890abcdef1234567890abcdef12345678';
			const { positions } = await import('#lib/state/earn/positions.svelte.js');

			mockReadContracts.mockResolvedValue(createMockContractResults(100n, 0n, 0n));

			// Fire multiple refreshes rapidly
			positions.refresh();
			positions.refresh();
			positions.refresh();
			await settled();

			// Should complete without errors
			expect(positions.earnLoading).toBe(false);
			expect(positions.earnError).toBe(null);
		});

		it('wraps non-Error exceptions in Error object', async () => {
			wallet.address = '0x1234567890abcdef1234567890abcdef12345678';
			const { positions } = await import('#lib/state/earn/positions.svelte.js');

			// Throw a non-Error value
			mockReadContracts.mockRejectedValueOnce('string error');

			positions.refresh();
			await settled();

			expect(positions.earnError).toBeInstanceOf(Error);
			expect(positions.earnError?.message).toBe('Failed to fetch earn positions');
		});
	});

	describe('while a page shows them', () => {
		const A = '0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa' as const;
		const B = '0xbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb' as const;
		const depositOf = (account: string) => (account === A ? 111n : 222n);

		beforeEach(() => {
			vi.useFakeTimers();
			mockReadContracts.mockImplementation(
				(_config, { contracts }: { contracts: { args: string[] }[] }) =>
					Promise.resolve(createMockContractResults(depositOf(contracts[0]!.args[0]!), 0n, 0n))
			);
		});

		afterEach(() => {
			vi.useRealTimers();
		});

		// No page asks: showing them is the ask
		it('reads the connected account’s deposits as a page comes to show them', async () => {
			wallet.address = A;
			const { positions, shown } = await load();
			expect(mockReadContracts).not.toHaveBeenCalled();

			shown();
			await settled();

			expect(positions.getEarnPosition('ETH')?.deposit).toBe(111n);
		});

		// Fetching on mount only kept the previous account's deposits on screen
		// after a switch, and showed none after a connect
		it('reads the new account’s on a switch and on a connect, and none without one', async () => {
			const { positions, shown, flushSync } = await load();
			shown();
			await settled();
			expect(mockReadContracts).not.toHaveBeenCalled();

			wallet.address = A;
			flushSync();
			await settled();
			expect(positions.getEarnPosition('ETH')?.deposit).toBe(111n);

			wallet.address = B;
			flushSync();
			expect(positions.earnPositions).toEqual([]);
			await settled();
			expect(positions.getEarnPosition('ETH')?.deposit).toBe(222n);

			wallet.address = undefined;
			flushSync();
			expect(positions.earnPositions).toEqual([]);
		});

		// A's reads landing after B's showed A's deposits for B
		it('ignores an earlier account’s reads that land after the current one’s', async () => {
			const pendingA: (() => void)[] = [];
			mockReadContracts.mockImplementation(
				(_config, { contracts }: { contracts: { args: unknown[] }[] }) =>
					contracts[0]!.args[0] === A
						? new Promise((resolve) =>
								pendingA.push(() => resolve(createMockContractResults(111n, 0n, 0n)))
							)
						: Promise.resolve(createMockContractResults(222n, 0n, 0n))
			);
			wallet.address = A;
			const { positions, shown, flushSync } = await load();
			shown();

			wallet.address = B;
			flushSync();
			await settled();
			pendingA.forEach((release) => release());
			await settled();

			expect(positions.getEarnPosition('ETH')?.deposit).toBe(222n);
		});

		// The account changed on a page that shows no deposits: the next reader
		// of them, shown or not, gets none of the account before's
		it('holds none of the account before’s once the wallet has switched, though no page showed the switch', async () => {
			wallet.address = A;
			const { positions, shown, flushSync } = await load();
			const stop = shown();
			await settled();
			stop();
			await settled();
			expect(positions.earnPositions).toHaveLength(3);

			wallet.address = B;
			flushSync();

			expect(positions.earnPositions).toEqual([]);
		});

		it('reads the deposits again once a block while shown, and not once the page is left', async () => {
			wallet.address = A;
			const { positions, shown } = await load();
			const { BLOCK_TIME_MS } = await import('#lib/utils/timing.js');
			const stop = shown();
			await settled();

			// A liquidation halves the deposit and pays it collateral, by someone else's transaction
			mockReadContracts.mockResolvedValue(createMockContractResults(50n, 7n, 0n));
			await vi.advanceTimersByTimeAsync(BLOCK_TIME_MS - 1);
			expect(positions.getEarnPosition('ETH')?.deposit).toBe(111n);
			await vi.advanceTimersByTimeAsync(1);
			expect(positions.getEarnPosition('ETH')?.deposit).toBe(50n);
			expect(positions.getEarnPosition('ETH')?.collGain).toBe(7n);

			stop();
			await settled();
			mockReadContracts.mockClear();
			await vi.advanceTimersByTimeAsync(5 * BLOCK_TIME_MS);
			expect(mockReadContracts).not.toHaveBeenCalled();
		});

		// The dashboard shows a spinner for the deposits while they load: a poll
		// that counted as loading swapped its cards for it every block
		it('is not loading while the deposits it shows are read again', async () => {
			wallet.address = A;
			const { positions, shown } = await load();
			const { BLOCK_TIME_MS } = await import('#lib/utils/timing.js');
			shown();
			await settled();

			// The next read is slow to land
			mockReadContracts.mockClear();
			mockReadContracts.mockImplementation(() => new Promise(() => {}));
			await vi.advanceTimersByTimeAsync(BLOCK_TIME_MS);

			expect(mockReadContracts).toHaveBeenCalled();
			expect(positions.earnLoading).toBe(false);
			expect(positions.getEarnPosition('ETH')?.deposit).toBe(111n);
		});

		// Read again each block, a failing read cleared its failure while it ran:
		// the alert went, and a spinner stood in for the deposits, every block
		it('keeps a failure, and is not loading, while it is read again', async () => {
			wallet.address = A;
			mockReadContracts.mockRejectedValue(new Error('RPC down'));
			const { positions, shown } = await load();
			const { BLOCK_TIME_MS } = await import('#lib/utils/timing.js');
			shown();
			await settled();
			expect(positions.earnError?.message).toBe('RPC down');

			mockReadContracts.mockClear();
			mockReadContracts.mockImplementation(() => new Promise(() => {}));
			await vi.advanceTimersByTimeAsync(BLOCK_TIME_MS);

			expect(mockReadContracts).toHaveBeenCalled();
			expect(positions.earnError?.message).toBe('RPC down');
			expect(positions.earnLoading).toBe(false);
		});

		it('reads the deposits again when a transaction changes them', async () => {
			wallet.address = A;
			const { positions, shown } = await load();
			const { invalidate } = await import('#lib/web3state/invalidation.js');
			shown();
			await settled();

			mockReadContracts.mockResolvedValue(createMockContractResults(250n, 0n, 0n));
			await invalidate(['earn']);

			expect(positions.getEarnPosition('ETH')?.deposit).toBe(250n);
		});

		it('reads nothing after a transaction while no page shows them', async () => {
			wallet.address = A;
			await load();
			const { invalidate } = await import('#lib/web3state/invalidation.js');

			await invalidate(['earn']);

			expect(mockReadContracts).not.toHaveBeenCalled();
		});

		// A liquidation of the account's own loan is a transaction on another
		// tag, and takes from its deposits too
		it('reads the deposits again after a transaction of any kind', async () => {
			wallet.address = A;
			const { shown } = await load();
			const { invalidate } = await import('#lib/web3state/invalidation.js');
			shown();
			await settled();
			mockReadContracts.mockClear();

			await invalidate(['loans']);

			expect(mockReadContracts).toHaveBeenCalled();
		});
	});
});

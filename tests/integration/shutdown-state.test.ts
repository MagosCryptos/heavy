import { describe, it, expect, beforeEach, vi, afterEach } from 'vitest';
import { BLOCK_TIME_MS } from '#lib/utils/timing.js';
import { settled } from '../mocks/settled.js';

// Mock readContracts from wagmi
const mockReadContracts = vi.fn();

vi.mock('viem/actions', async (importOriginal) => ({
	...(await importOriginal<typeof import('viem/actions')>()),
	getBlockNumber: async () => 1n,
	getBlock: async () => ({
		number: 1n,
		hash: '0x0000000000000000000000000000000000000000000000000000000000000001'
	}),
	multicall: (...args: unknown[]) => mockReadContracts(...args)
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

// shutdownTime values: 0 = active, nonzero unix timestamp = shut down
const SHUTDOWN_TIMESTAMP = 1750000000n;

// The stops of what a test showed, ended after it
const stops: (() => void)[] = [];

/** Shows them as a page does, until the stop it returns: showing them is what reads them */
async function shown(stateObject: { readonly branchStatuses: unknown }) {
	const { show } = await import('#lib/web3state/testing.svelte.js');
	const stop = show(() => stateObject.branchStatuses);
	// Its calls go out once the head they are made at is known
	await settled();
	return stop;
}

/** A page shows them from now on, as a banner does on every page, and their first read lands */
async function watch(stateObject: { readonly branchStatuses: unknown }) {
	stops.push(await shown(stateObject));
	await settled();
}

/** Lets the next block's read land */
async function nextBlock() {
	await vi.advanceTimersByTimeAsync(BLOCK_TIME_MS);
}

// Helper to create mock contract results
function shutdownResults(
	eth: bigint,
	wsteth: bigint,
	reth: bigint
): { result: bigint; status: 'success' }[] {
	return [
		{ result: eth, status: 'success' },
		{ result: wsteth, status: 'success' },
		{ result: reth, status: 'success' }
	];
}

describe('shutdown', () => {
	beforeEach(async () => {
		vi.clearAllMocks();
		vi.useFakeTimers();
		vi.resetModules();
	});

	afterEach(() => {
		stops.splice(0).forEach((stop) => stop());
		vi.useRealTimers();
	});

	describe('initialization', () => {
		it('starts with empty branch statuses', async () => {
			const { shutdown } = await import('#lib/state/protocol/shutdown.svelte.js');

			expect(shutdown.branchStatuses).toEqual([]);
			expect(shutdown.loading).toBe(false);
			expect(shutdown.error).toBe(null);
		});

		it('deriveds are empty initially', async () => {
			const { shutdown } = await import('#lib/state/protocol/shutdown.svelte.js');

			expect(shutdown.isAnyShutdown).toBe(false);
			expect(shutdown.branchesInShutdown).toEqual([]);
			expect(shutdown.branchNamesInShutdown).toBe('');
		});
	});

	describe('reading the status', () => {
		// A slow poll landing after a newer one reopened a shut-down branch
		// A slow poll landing after a newer one flipped the banner back. A newer
		// poll shares the read in progress, so there is no second answer to
		// land first
		it('shares the read in progress with a newer poll', async () => {
			const { shutdown } = await import('#lib/state/protocol/shutdown.svelte.js');
			mockReadContracts.mockResolvedValueOnce(shutdownResults(0n, 0n, 0n));
			await watch(shutdown);

			let release!: (value: unknown) => void;
			mockReadContracts.mockReturnValueOnce(new Promise((resolve) => (release = resolve)));
			// The next block's read is still out when the one after asks
			await nextBlock();
			await nextBlock();
			release(shutdownResults(SHUTDOWN_TIMESTAMP, 0n, 0n));
			await settled();

			expect(mockReadContracts).toHaveBeenCalledTimes(2);
			expect(shutdown.isBranchShutdown(0)).toBe(true);
		});

		it('parses all-active branches (shutdownTime 0)', async () => {
			const { shutdown } = await import('#lib/state/protocol/shutdown.svelte.js');

			mockReadContracts.mockResolvedValueOnce(shutdownResults(0n, 0n, 0n));

			await watch(shutdown);

			expect(shutdown.branchStatuses).toHaveLength(3);
			expect(shutdown.branchStatuses.every((b) => !b.isShutdown)).toBe(true);
			expect(shutdown.branchStatuses.every((b) => b.shutdownTime === 0)).toBe(true);
			expect(shutdown.isAnyShutdown).toBe(false);
		});

		it('queries shutdownTime on each branch TroveManager', async () => {
			const { shutdown } = await import('#lib/state/protocol/shutdown.svelte.js');

			mockReadContracts.mockResolvedValueOnce(shutdownResults(0n, 0n, 0n));

			await watch(shutdown);

			const call = mockReadContracts.mock.calls[0]![1];
			expect(call.allowFailure).toBe(true);
			expect(call.contracts).toHaveLength(3);
			expect(call.contracts[0]).toEqual(
				expect.objectContaining({ address: '0x0TroveManager', functionName: 'shutdownTime' })
			);
			expect(call.contracts[2]).toEqual(
				expect.objectContaining({ address: '0x2TroveManager', functionName: 'shutdownTime' })
			);
		});

		it('flags a branch with nonzero shutdownTime as shut down', async () => {
			const { shutdown } = await import('#lib/state/protocol/shutdown.svelte.js');

			mockReadContracts.mockResolvedValueOnce(shutdownResults(0n, SHUTDOWN_TIMESTAMP, 0n));

			await watch(shutdown);

			const wsteth = shutdown.getBranchStatus(1);
			expect(wsteth?.isShutdown).toBe(true);
			expect(wsteth?.shutdownTime).toBe(Number(SHUTDOWN_TIMESTAMP));
			expect(shutdown.getBranchStatus(0)?.isShutdown).toBe(false);
			expect(shutdown.getBranchStatus(2)?.isShutdown).toBe(false);
		});

		it('preserves branch order and ids', async () => {
			const { shutdown } = await import('#lib/state/protocol/shutdown.svelte.js');

			mockReadContracts.mockResolvedValueOnce(shutdownResults(0n, 0n, SHUTDOWN_TIMESTAMP));

			await watch(shutdown);

			expect(shutdown.branchStatuses.map((b) => b.branchId)).toEqual([0, 1, 2]);
			expect(shutdown.branchStatuses.map((b) => b.symbol)).toEqual(['ETH', 'WSTETH', 'RETH']);
		});

		it('skips branches whose read failed (fail-open)', async () => {
			const { shutdown } = await import('#lib/state/protocol/shutdown.svelte.js');

			mockReadContracts.mockResolvedValueOnce([
				{ result: SHUTDOWN_TIMESTAMP, status: 'success' },
				{ error: new Error('read failed'), status: 'failure' },
				{ result: 0n, status: 'success' }
			]);

			await watch(shutdown);

			expect(shutdown.branchStatuses).toHaveLength(2);
			expect(shutdown.isBranchShutdown(0)).toBe(true);
			// Failed branch fails open
			expect(shutdown.isBranchShutdown(1)).toBe(false);
			expect(shutdown.isBranchShutdown(2)).toBe(false);
		});

		// A shut-down branch must not read as active because one call failed
		it('keeps a branch’s last status when a later read of it fails (fail-closed)', async () => {
			const { shutdown } = await import('#lib/state/protocol/shutdown.svelte.js');

			mockReadContracts.mockResolvedValueOnce(shutdownResults(SHUTDOWN_TIMESTAMP, 0n, 0n));
			await watch(shutdown);

			mockReadContracts.mockResolvedValueOnce([
				{ error: new Error('read failed'), status: 'failure' },
				{ result: 0n, status: 'success' },
				{ result: 0n, status: 'success' }
			]);
			await nextBlock();

			expect(shutdown.isBranchShutdown(0)).toBe(true);
			expect(shutdown.branchStatuses).toHaveLength(3);
		});

		// A batch that comes back short is a read that failed for the branches it lacks
		it('treats a missing result like a failed read: the last status stays, a new branch is skipped', async () => {
			const { shutdown } = await import('#lib/state/protocol/shutdown.svelte.js');

			mockReadContracts.mockResolvedValueOnce(shutdownResults(SHUTDOWN_TIMESTAMP, 0n, 0n));
			await watch(shutdown);
			mockReadContracts.mockResolvedValueOnce([{ result: 0n, status: 'success' }]);
			await nextBlock();

			expect(shutdown.branchStatuses.map((b) => [b.branchId, b.isShutdown])).toEqual([
				[0, false],
				[1, false],
				[2, false]
			]);
		});

		it('keeps previous statuses when the fetch rejects', async () => {
			const { shutdown } = await import('#lib/state/protocol/shutdown.svelte.js');

			mockReadContracts.mockResolvedValueOnce(shutdownResults(SHUTDOWN_TIMESTAMP, 0n, 0n));
			await watch(shutdown);
			expect(shutdown.isBranchShutdown(0)).toBe(true);

			mockReadContracts.mockRejectedValueOnce(new Error('RPC down'));
			await nextBlock();

			expect(shutdown.error).toBeInstanceOf(Error);
			expect(shutdown.loading).toBe(false);
			// Previous statuses preserved
			expect(shutdown.isBranchShutdown(0)).toBe(true);
			expect(shutdown.branchStatuses).toHaveLength(3);
		});
	});

	describe('isBranchShutdown', () => {
		it('returns false before any fetch (fail-open)', async () => {
			const { shutdown } = await import('#lib/state/protocol/shutdown.svelte.js');

			expect(shutdown.isBranchShutdown(0)).toBe(false);
			expect(shutdown.isBranchShutdown(1)).toBe(false);
		});

		it('returns false for an unknown branch id', async () => {
			const { shutdown } = await import('#lib/state/protocol/shutdown.svelte.js');

			mockReadContracts.mockResolvedValueOnce(shutdownResults(0n, 0n, 0n));
			await watch(shutdown);

			expect(shutdown.isBranchShutdown(99 as any)).toBe(false);
		});

		it('returns true only for the shut-down branch', async () => {
			const { shutdown } = await import('#lib/state/protocol/shutdown.svelte.js');

			mockReadContracts.mockResolvedValueOnce(shutdownResults(0n, 0n, SHUTDOWN_TIMESTAMP));
			await watch(shutdown);

			expect(shutdown.isBranchShutdown(0)).toBe(false);
			expect(shutdown.isBranchShutdown(1)).toBe(false);
			expect(shutdown.isBranchShutdown(2)).toBe(true);
		});
	});

	describe('derived values', () => {
		it('reflects a mixed shutdown state', async () => {
			const { shutdown } = await import('#lib/state/protocol/shutdown.svelte.js');

			mockReadContracts.mockResolvedValueOnce(
				shutdownResults(SHUTDOWN_TIMESTAMP, 0n, SHUTDOWN_TIMESTAMP)
			);
			await watch(shutdown);

			expect(shutdown.isAnyShutdown).toBe(true);
			expect(shutdown.branchesInShutdown.map((b) => b.symbol)).toEqual(['ETH', 'RETH']);
			expect(shutdown.branchNamesInShutdown).toBe('ETH, RETH');
		});

		it('clears deriveds when a branch transitions back to active', async () => {
			const { shutdown } = await import('#lib/state/protocol/shutdown.svelte.js');

			mockReadContracts.mockResolvedValueOnce(shutdownResults(SHUTDOWN_TIMESTAMP, 0n, 0n));
			await watch(shutdown);
			expect(shutdown.isAnyShutdown).toBe(true);

			mockReadContracts.mockResolvedValueOnce(shutdownResults(0n, 0n, 0n));
			await nextBlock();

			expect(shutdown.isAnyShutdown).toBe(false);
			expect(shutdown.branchesInShutdown).toEqual([]);
			expect(shutdown.branchNamesInShutdown).toBe('');
		});
	});

	describe('while a page shows them', () => {
		it('fetches immediately on start', async () => {
			const { shutdown } = await import('#lib/state/protocol/shutdown.svelte.js');

			mockReadContracts.mockResolvedValue(shutdownResults(0n, 0n, 0n));

			stops.push(await shown(shutdown));

			expect(mockReadContracts).toHaveBeenCalledTimes(1);
		});

		it('polls once a block', async () => {
			const { shutdown } = await import('#lib/state/protocol/shutdown.svelte.js');

			mockReadContracts.mockResolvedValue(shutdownResults(0n, 0n, 0n));

			stops.push(await shown(shutdown));
			expect(mockReadContracts).toHaveBeenCalledTimes(1);

			await vi.advanceTimersByTimeAsync(BLOCK_TIME_MS - 1);
			expect(mockReadContracts).toHaveBeenCalledTimes(1);

			await vi.advanceTimersByTimeAsync(1);
			expect(mockReadContracts).toHaveBeenCalledTimes(2);
		});

		it('cleanup function stops polling', async () => {
			const { shutdown } = await import('#lib/state/protocol/shutdown.svelte.js');

			mockReadContracts.mockResolvedValue(shutdownResults(0n, 0n, 0n));

			const cleanup = await shown(shutdown);
			expect(mockReadContracts).toHaveBeenCalledTimes(1);

			cleanup();

			await vi.advanceTimersByTimeAsync(5 * BLOCK_TIME_MS);
			expect(mockReadContracts).toHaveBeenCalledTimes(1);
		});
	});
});

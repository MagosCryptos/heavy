import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { BLOCK_TIME_MS } from '#lib/utils/timing.js';
import { branchReads } from '../mocks/branchReads.js';
import { settled } from '../mocks/settled.js';

const mockReadContracts = vi.fn();
const mockGraphQuery = vi.fn();

vi.mock('viem/actions', async (importOriginal) => ({
	...(await importOriginal<typeof import('viem/actions')>()),
	getBlockNumber: async () => 1n,
	getBlock: async () => ({
		number: 1n,
		hash: '0x0000000000000000000000000000000000000000000000000000000000000001'
	}),
	multicall: (...args: unknown[]) => mockReadContracts(...args)
}));

vi.mock('#lib/internals/graphql/index.js', () => ({
	graphQuery: (...args: unknown[]) => mockGraphQuery(...args)
}));

vi.mock('#lib/internals/web3/index.js', () => ({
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

vi.mock('#lib/state/protocol/prices.svelte.js', () => ({
	prices: {
		loadedPrices: () => Promise.resolve({ ETH: 10n ** 18n, WSTETH: 10n ** 18n, RETH: 10n ** 18n })
	}
}));

const E18 = 10n ** 18n;

function answerWith(debts: bigint[]) {
	mockReadContracts.mockImplementation(
		branchReads({
			counts: [3n, 2n, 1n],
			debts,
			colls: [2n * E18, 2n * E18, 2n * E18],
			ccrs: [15n * 10n ** 17n, 16n * 10n ** 17n, 16n * 10n ** 17n]
		})
	);
}

// The stops of what a test kept fresh, ended after it
const stops: (() => void)[] = [];

// Loaded after each reset of the modules, with the Svelte the state objects are loaded with
let show: typeof import('#lib/web3state/testing.svelte.js').show;

/** A page shows the safety statuses from now on, as the banner does: showing them is what reads them */
function watch(stateObject: { readonly branchStatuses: unknown }) {
	stops.push(show(() => stateObject.branchStatuses));
}

describe('the branch figures the safety-mode state object and the protocol stats share', () => {
	beforeEach(async () => {
		vi.clearAllMocks();
		vi.useFakeTimers();
		vi.resetModules();
		({ show } = await import('#lib/web3state/testing.svelte.js'));
		mockGraphQuery.mockResolvedValue({ interestRateBrackets: [], collaterals: [] });
	});

	afterEach(() => {
		stops.splice(0).forEach((stop) => stop());
		vi.useRealTimers();
	});

	it('are one multicall when both state objects ask at once', async () => {
		const { protocolStats } = await import('#lib/state/protocol/stats.svelte.js');
		const { safetyMode } = await import('#lib/state/protocol/safetyMode.svelte.js');
		answerWith([5n * E18, 6n * E18, 7n * E18]);

		protocolStats.refresh();
		watch(safetyMode);
		await settled();

		expect(mockReadContracts).toHaveBeenCalledTimes(1);
		// ...and both state objects got what they read
		expect(protocolStats.stats?.totalDebt).toBe(18n * E18);
		expect(protocolStats.stats?.totalActiveTroves).toBe(6);
		expect(safetyMode.getBranchTotals(1)?.totalDebt).toBe(6n * E18);
	});

	it('are read again by an ask that comes after the first read has landed', async () => {
		const { protocolStats } = await import('#lib/state/protocol/stats.svelte.js');
		const { safetyMode } = await import('#lib/state/protocol/safetyMode.svelte.js');
		answerWith([5n * E18, 6n * E18, 7n * E18]);
		watch(safetyMode);
		await settled();

		answerWith([8n * E18, 9n * E18, 10n * E18]);
		protocolStats.refresh();
		await settled();

		expect(mockReadContracts).toHaveBeenCalledTimes(2);
		// The stats are not a read older than the ask that wanted them
		expect(protocolStats.stats?.totalDebt).toBe(27n * E18);
	});

	it('fail for both state objects when the one read fails', async () => {
		const { protocolStats } = await import('#lib/state/protocol/stats.svelte.js');
		const { safetyMode } = await import('#lib/state/protocol/safetyMode.svelte.js');
		vi.spyOn(console, 'error').mockImplementation(() => {});
		mockReadContracts.mockRejectedValue(new Error('RPC down'));

		protocolStats.refresh();
		watch(safetyMode);
		await settled();

		expect(mockReadContracts).toHaveBeenCalledTimes(1);
		expect(protocolStats.stats).toBe(null);
		expect(safetyMode.error?.message).toBe('RPC down');
	});

	// A read in progress when a transaction lands began before it
	it('start over, not join a read in progress, when a transaction changes the branches', async () => {
		const { safetyMode } = await import('#lib/state/protocol/safetyMode.svelte.js');
		const { invalidate } = await import('#lib/web3state/index.js');
		answerWith([5n * E18, 6n * E18, 7n * E18]);
		watch(safetyMode);
		await settled();

		// A poll whose answer is from before the transaction
		const before = branchReads({
			counts: [3n, 2n, 1n],
			debts: [1n, 1n, 1n],
			colls: [2n * E18, 2n * E18, 2n * E18],
			ccrs: [15n * 10n ** 17n, 16n * 10n ** 17n, 16n * 10n ** 17n]
		});
		let release!: () => void;
		mockReadContracts.mockImplementationOnce(
			(config: unknown, args: { contracts: never[] }) =>
				new Promise((resolve) => (release = () => resolve(before(config, args))))
		);
		answerWith([8n * E18, 9n * E18, 10n * E18]);
		// The next block's
		await vi.advanceTimersByTimeAsync(BLOCK_TIME_MS);

		await invalidate(['branches']);
		release();
		await settled();

		expect(mockReadContracts).toHaveBeenCalledTimes(3);
		expect(safetyMode.getBranchTotals(0)?.totalDebt).toBe(8n * E18);
	});
});

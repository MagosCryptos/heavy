import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { BLOCK_TIME_MS } from '#lib/utils/timing.js';
import { settled } from '../mocks/settled.js';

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

// Mock liquityStats state object
let mockLiquityStatsLoaded = false;
const mockGetSpApy1d = vi.fn();

vi.mock('#lib/state/protocol/liquityStats.svelte.js', () => ({
	liquityStats: {
		get isLoaded() {
			return mockLiquityStatsLoaded;
		},
		getSpApy1d: (symbol: string) => mockGetSpApy1d(symbol),
		// The spot APR is not what the vault's figure is built from
		getSpApy: () => 99
	}
}));

// The vault's reads are mocked; calculateSboldApr is the real one
let mockSboldEnabled = true;
let mockYboldEnabled = false;
const mockGetSboldPosition = vi.fn();
const mockGetSboldStats = vi.fn();

vi.mock('#lib/internals/sbold/vault.js', async (importOriginal) => ({
	...(await importOriginal<typeof import('#lib/internals/sbold/vault.js')>()),
	isSboldEnabled: () => mockSboldEnabled,
	isYboldEnabled: () => mockYboldEnabled,
	getSboldPosition: (...args: unknown[]) => mockGetSboldPosition(...args),
	getSboldStats: (...args: unknown[]) => mockGetSboldStats(...args)
}));

// Test data
const USER_ADDRESS = '0x1234567890abcdef1234567890abcdef12345678' as const;

const mockPosition = {
	owner: USER_ADDRESS,
	sboldBalance: 1000n * 10n ** 18n, // 1000 sBOLD
	boldValue: 1050n * 10n ** 18n, // 1050 BOLD (rate ~1.05)
	redeemable: 1000n * 10n ** 18n // all of it
};

const mockStats = {
	totalSupply: 1_000_000n * 10n ** 18n, // 1M sBOLD
	totalBold: 1_050_000n * 10n ** 18n, // 1.05M BOLD
	sboldRate: 1.05,
	weights: [
		{ branchId: 0, weight: 0.4 }, // 40% ETH
		{ branchId: 1, weight: 0.35 }, // 35% WSTETH
		{ branchId: 2, weight: 0.25 } // 25% RETH
	]
};

async function importSbold() {
	const { sbold } = await import('#lib/state/earn/sbold.svelte.js');
	return sbold;
}

// The stops of what a test showed, ended after it
const stops: (() => void)[] = [];

/** A page shows the position and the vault's figures from now on: showing them is what reads them */
async function shown(sbold: Awaited<ReturnType<typeof importSbold>>) {
	const { show } = await import('#lib/web3state/testing.svelte.js');
	stops.push(show(() => [sbold.position, sbold.stats]));
}

/** The wallet switches to another account, or disconnects */
async function switchTo(account: `0x${string}` | undefined) {
	const { flushSync } = await import('svelte');
	wallet.address = account;
	flushSync();
}

describe('sbold', () => {
	beforeEach(async () => {
		vi.clearAllMocks();
		mockSboldEnabled = true;
		mockYboldEnabled = false;
		mockLiquityStatsLoaded = false;
		vi.resetModules();
		const { createReactiveState } = await import('../mocks/reactiveState.svelte.js');
		wallet = createReactiveState<{ address: `0x${string}` | undefined }>({ address: undefined });
	});

	afterEach(() => {
		stops.splice(0).forEach((stop) => stop());
	});

	describe('initialization', () => {
		// The rate used to default to 1 and the TVL to 0, which the pages
		// showed as if read
		it('has no figure before one is read', async () => {
			const sbold = await importSbold();

			expect(sbold.position).toBe(null);
			expect(sbold.stats).toBe(null);
			expect(sbold.sboldRate).toBe(null);
			expect(sbold.totalBold).toBe(null);
			expect(sbold.boldValue).toBe(null);
			expect(sbold.sboldBalance).toBe(null);
			expect(sbold.apr).toBe(null);
			expect(sbold.hasPosition).toBe(false);
			expect(sbold.positionUnavailable).toBe(false);
			expect(sbold.statsUnavailable).toBe(false);
		});

		it('reflects the yBOLD config', async () => {
			mockYboldEnabled = true;
			const sbold = await importSbold();

			expect(sbold.isYboldEnabled).toBe(true);
		});
	});

	describe('the position', () => {
		it('reads nothing when SBOLD is disabled', async () => {
			mockSboldEnabled = false;
			wallet.address = USER_ADDRESS;
			const sbold = await importSbold();

			sbold.refresh();
			await settled();

			expect(sbold.position).toBe(null);
			expect(mockGetSboldPosition).not.toHaveBeenCalled();
		});

		it('reads nothing without a wallet', async () => {
			const sbold = await importSbold();

			sbold.refresh();
			await settled();

			expect(sbold.position).toBe(null);
			expect(mockGetSboldPosition).not.toHaveBeenCalled();
		});

		// A's position landing after B's showed A's sBOLD for B
		it('ignores an earlier account’s position that lands after the current one’s', async () => {
			const B = '0xbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb' as const;
			let releaseA!: (value: typeof mockPosition) => void;
			mockGetSboldPosition
				.mockReturnValueOnce(new Promise((resolve) => (releaseA = resolve)))
				.mockResolvedValueOnce({ ...mockPosition, owner: B, sboldBalance: 2n });
			const sbold = await importSbold();

			wallet.address = USER_ADDRESS;
			sbold.refresh();
			await switchTo(B);
			sbold.refresh();
			await settled();
			releaseA(mockPosition);
			await settled();

			expect(sbold.position?.owner).toBe(B);
		});

		it("reads the connected account's position", async () => {
			wallet.address = USER_ADDRESS;
			let release!: (value: typeof mockPosition) => void;
			mockGetSboldPosition.mockReturnValueOnce(new Promise((resolve) => (release = resolve)));
			const sbold = await importSbold();

			sbold.refresh();
			expect(sbold.positionLoading).toBe(true);
			release(mockPosition);
			await settled();

			expect(mockGetSboldPosition).toHaveBeenCalledWith(USER_ADDRESS);
			expect(sbold.positionLoading).toBe(false);
			expect(sbold.positionError).toBe(null);
			expect(sbold.sboldBalance).toBe(1000n * 10n ** 18n);
			expect(sbold.boldValue).toBe(1050n * 10n ** 18n);
			expect(sbold.hasPosition).toBe(true);
		});

		it('has no position for a zero balance', async () => {
			wallet.address = USER_ADDRESS;
			mockGetSboldPosition.mockResolvedValueOnce({ ...mockPosition, sboldBalance: 0n });
			const sbold = await importSbold();

			sbold.refresh();
			await settled();

			expect(sbold.hasPosition).toBe(false);
			expect(sbold.positionUnavailable).toBe(false);
		});

		// It was the value less what the redemption pays, which went under 0 for
		// a vault that pays nothing out: its `maxWithdraw`, 0, was the value
		it('values what a redemption leaves, down to 0 and never under it', async () => {
			wallet.address = USER_ADDRESS;
			mockGetSboldPosition.mockResolvedValueOnce({ ...mockPosition, redeemable: 0n });
			const sbold = await importSbold();
			expect(sbold.valueAfterRedeem(1n)).toBe(null);

			sbold.refresh();
			await settled();

			expect(sbold.redeemable).toBe(0n);
			expect(sbold.boldValue).toBe(1050n * 10n ** 18n);
			// A quarter redeemed leaves three quarters of 1,050 BOLD
			expect(sbold.valueAfterRedeem(250n * 10n ** 18n)).toBe(7875n * 10n ** 17n);
			expect(sbold.valueAfterRedeem(1000n * 10n ** 18n)).toBe(0n);
			expect(sbold.valueAfterRedeem(1001n * 10n ** 18n)).toBe(0n);
		});

		it('reports a failed read, and shows no balance for it', async () => {
			wallet.address = USER_ADDRESS;
			const error = new Error('RPC error');
			mockGetSboldPosition.mockRejectedValueOnce(error);
			const sbold = await importSbold();

			sbold.refresh();
			await settled();

			expect(sbold.positionError).toBe(error);
			expect(sbold.positionUnavailable).toBe(true);
			expect(sbold.positionLoading).toBe(false);
			expect(sbold.sboldBalance).toBe(null);
			expect(sbold.boldValue).toBe(null);
		});

		it('keeps the last position when a re-read fails', async () => {
			wallet.address = USER_ADDRESS;
			mockGetSboldPosition
				.mockResolvedValueOnce(mockPosition)
				.mockRejectedValueOnce(new Error('RPC error'));
			const sbold = await importSbold();

			sbold.refresh();
			await settled();
			sbold.refresh();
			await settled();

			expect(sbold.position).toEqual(mockPosition);
			expect(sbold.positionError).not.toBe(null);
			expect(sbold.positionUnavailable).toBe(false);
		});

		it('wraps non-Error exceptions', async () => {
			wallet.address = USER_ADDRESS;
			mockGetSboldPosition.mockRejectedValueOnce('string error');
			const sbold = await importSbold();

			sbold.refresh();
			await settled();

			expect(sbold.positionError).toBeInstanceOf(Error);
			expect(sbold.positionError?.message).toBe('Failed to fetch SBOLD position');
		});

		it('clears the error when a retry succeeds', async () => {
			wallet.address = USER_ADDRESS;
			mockGetSboldPosition
				.mockRejectedValueOnce(new Error('Failed'))
				.mockResolvedValueOnce(mockPosition);
			const sbold = await importSbold();

			sbold.refresh();
			await settled();
			sbold.refresh();
			await settled();

			expect(sbold.positionError).toBe(null);
			expect(sbold.positionUnavailable).toBe(false);
			expect(sbold.position).toEqual(mockPosition);
		});

		it('shows nothing of the position, or of its error, once the account has changed', async () => {
			wallet.address = USER_ADDRESS;
			mockGetSboldPosition.mockRejectedValueOnce(new Error('Failed'));
			const sbold = await importSbold();
			sbold.refresh();
			await settled();
			expect(sbold.positionUnavailable).toBe(true);

			await switchTo('0xbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb');

			expect(sbold.position).toBe(null);
			expect(sbold.positionError).toBe(null);
			expect(sbold.positionUnavailable).toBe(false);
		});
	});

	describe('the vault', () => {
		it('reads nothing when SBOLD is disabled', async () => {
			mockSboldEnabled = false;
			const sbold = await importSbold();

			sbold.refresh();
			await settled();

			expect(sbold.stats).toBe(null);
			expect(mockGetSboldStats).not.toHaveBeenCalled();
		});

		it("reads the vault's figures", async () => {
			let release!: (value: typeof mockStats) => void;
			mockGetSboldStats.mockReturnValueOnce(new Promise((resolve) => (release = resolve)));
			const sbold = await importSbold();

			sbold.refresh();
			expect(sbold.statsLoading).toBe(true);
			release(mockStats);
			await settled();

			expect(sbold.statsLoading).toBe(false);
			expect(sbold.statsError).toBe(null);
			expect(sbold.sboldRate).toBe(1.05);
			expect(sbold.totalBold).toBe(1_050_000n * 10n ** 18n);
		});

		it('says it is closed once it is read to be, and not before', async () => {
			mockGetSboldStats.mockResolvedValue({ ...mockStats, closed: true });
			const sbold = await importSbold();
			expect(sbold.closed).toBe(false);

			sbold.refresh();
			await settled();

			expect(sbold.closed).toBe(true);
		});

		// A newer refresh shares the read in progress, so there is no second
		// answer for an older one to land after
		it('shares the read in progress with a newer refresh', async () => {
			mockGetSboldStats.mockResolvedValueOnce(mockStats);
			const sbold = await importSbold();
			sbold.refresh();
			await settled();

			let release!: (value: typeof mockStats) => void;
			mockGetSboldStats.mockReturnValueOnce(new Promise((resolve) => (release = resolve)));
			sbold.refresh();
			sbold.refresh();
			release({ ...mockStats, sboldRate: 1.2 });
			await settled();

			expect(mockGetSboldStats).toHaveBeenCalledTimes(2);
			expect(sbold.sboldRate).toBe(1.2);
			expect(sbold.statsLoading).toBe(false);
		});

		it('reports a failed read, and shows no rate or TVL for it', async () => {
			const error = new Error('Contract error');
			mockGetSboldStats.mockRejectedValueOnce(error);
			const sbold = await importSbold();

			sbold.refresh();
			await settled();

			expect(sbold.statsError).toBe(error);
			expect(sbold.statsUnavailable).toBe(true);
			expect(sbold.statsLoading).toBe(false);
			expect(sbold.sboldRate).toBe(null);
			expect(sbold.totalBold).toBe(null);
		});

		it('keeps the last figures when a re-read fails', async () => {
			mockGetSboldStats
				.mockResolvedValueOnce(mockStats)
				.mockRejectedValueOnce(new Error('Contract error'));
			const sbold = await importSbold();

			sbold.refresh();
			await settled();
			sbold.refresh();
			await settled();

			expect(sbold.sboldRate).toBe(1.05);
			expect(sbold.statsError).not.toBe(null);
			expect(sbold.statsUnavailable).toBe(false);
		});

		it('wraps non-Error exceptions', async () => {
			mockGetSboldStats.mockRejectedValueOnce('string error');
			const sbold = await importSbold();

			sbold.refresh();
			await settled();

			expect(sbold.statsError).toBeInstanceOf(Error);
			expect(sbold.statsError?.message).toBe('Failed to fetch SBOLD stats');
		});

		it('clears the error when a retry succeeds', async () => {
			mockGetSboldStats.mockRejectedValueOnce(new Error('Failed')).mockResolvedValueOnce(mockStats);
			const sbold = await importSbold();

			sbold.refresh();
			await settled();
			sbold.refresh();
			await settled();

			expect(sbold.statsError).toBe(null);
			expect(sbold.statsUnavailable).toBe(false);
		});
	});

	describe('refresh', () => {
		it('reads both, and one failing leaves the other', async () => {
			wallet.address = USER_ADDRESS;
			mockGetSboldPosition.mockRejectedValueOnce(new Error('Position error'));
			mockGetSboldStats.mockResolvedValueOnce(mockStats);
			const sbold = await importSbold();

			sbold.refresh();
			await settled();

			expect(sbold.positionUnavailable).toBe(true);
			expect(sbold.stats).toEqual(mockStats);
		});
	});

	describe('apr', () => {
		it('is null until the pool APRs are loaded', async () => {
			mockGetSboldStats.mockResolvedValueOnce(mockStats);
			const sbold = await importSbold();

			sbold.refresh();
			await settled();

			expect(sbold.apr).toBe(null);
		});

		it("weights the pools' 1-day average APRs by the vault allocation", async () => {
			mockLiquityStatsLoaded = true;
			const aprs: Record<string, number> = { ETH: 5.0, WSTETH: 6.0, RETH: 4.0 };
			mockGetSpApy1d.mockImplementation((symbol: string) => aprs[symbol] ?? null);
			mockGetSboldStats.mockResolvedValueOnce(mockStats);
			const sbold = await importSbold();

			sbold.refresh();
			await settled();

			// 5*0.4 + 6*0.35 + 4*0.25 = 5.1
			expect(sbold.apr).toBeCloseTo(5.1, 2);
		});

		it('leaves out pools without an APR', async () => {
			mockLiquityStatsLoaded = true;
			mockGetSpApy1d.mockImplementation((symbol: string) => (symbol === 'ETH' ? 5.0 : null));
			mockGetSboldStats.mockResolvedValueOnce(mockStats);
			const sbold = await importSbold();

			sbold.refresh();
			await settled();

			expect(sbold.apr).toBe(5);
		});
	});

	describe('invalidation', () => {
		it('reads the position and the vault again when a transaction changes them', async () => {
			wallet.address = USER_ADDRESS;
			mockGetSboldPosition.mockResolvedValue(mockPosition);
			mockGetSboldStats.mockResolvedValue(mockStats);
			const sbold = await importSbold();
			const { invalidate } = await import('#lib/web3state/invalidation.js');
			await shown(sbold);
			await settled();

			mockGetSboldPosition.mockResolvedValue({ ...mockPosition, sboldBalance: 5n });
			mockGetSboldStats.mockResolvedValue({ ...mockStats, sboldRate: 1.1 });
			await invalidate(['sbold']);

			expect(sbold.sboldBalance).toBe(5n);
			expect(sbold.sboldRate).toBe(1.1);
		});

		// The vault's yield moves what a share is worth with nothing sent
		it('reads the position and the vault again once a block while a page shows them', async () => {
			vi.useFakeTimers();
			try {
				wallet.address = USER_ADDRESS;
				mockGetSboldPosition.mockResolvedValue(mockPosition);
				mockGetSboldStats.mockResolvedValue(mockStats);
				const sbold = await importSbold();
				await shown(sbold);
				await settled();

				mockGetSboldPosition.mockResolvedValue({ ...mockPosition, boldValue: 123n });
				mockGetSboldStats.mockResolvedValue({ ...mockStats, sboldRate: 1.2 });
				await vi.advanceTimersByTimeAsync(BLOCK_TIME_MS);

				expect(sbold.boldValue).toBe(123n);
				expect(sbold.sboldRate).toBe(1.2);
			} finally {
				vi.useRealTimers();
			}
		});

		it('reads the vault again with no wallet connected: its figures are no account’s', async () => {
			wallet.address = undefined;
			mockGetSboldStats.mockResolvedValue(mockStats);
			const sbold = await importSbold();
			const { invalidate } = await import('#lib/web3state/invalidation.js');
			await shown(sbold);
			await settled();
			expect(sbold.position).toBeNull();

			mockGetSboldStats.mockResolvedValue({ ...mockStats, sboldRate: 1.2 });
			await invalidate(['sbold']);

			expect(sbold.sboldRate).toBe(1.2);
		});

		it('reads the position and the vault again after reads that failed', async () => {
			vi.spyOn(console, 'error').mockImplementation(() => {});
			wallet.address = USER_ADDRESS;
			mockGetSboldPosition.mockRejectedValueOnce(new Error('rpc down'));
			mockGetSboldStats.mockRejectedValueOnce(new Error('rpc down'));
			const sbold = await importSbold();
			const { invalidate } = await import('#lib/web3state/invalidation.js');
			await shown(sbold);
			await settled();
			expect(sbold.positionUnavailable).toBe(true);

			mockGetSboldPosition.mockResolvedValue(mockPosition);
			mockGetSboldStats.mockResolvedValue(mockStats);
			await invalidate(['sbold']);

			expect(sbold.position).toEqual(mockPosition);
			expect(sbold.stats).toEqual(mockStats);
		});

		it('reads nothing while no page shows them', async () => {
			wallet.address = USER_ADDRESS;
			await importSbold();
			const { invalidate } = await import('#lib/web3state/invalidation.js');

			await invalidate(['sbold']);

			expect(mockGetSboldPosition).not.toHaveBeenCalled();
			expect(mockGetSboldStats).not.toHaveBeenCalled();
		});
	});
});

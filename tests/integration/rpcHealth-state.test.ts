import { describe, it, expect, beforeEach, vi, afterEach } from 'vitest';
import { BLOCK_TIME_MS } from '#lib/utils/timing.js';

// Mock getBlockNumber from wagmi
const mockGetBlockNumber = vi.fn();

vi.mock('@wagmi/core', () => ({
	getBlockNumber: (...args: unknown[]) => mockGetBlockNumber(...args)
}));

// Mock web3 module
vi.mock('#lib/internals/web3/index.js', () => ({
	CHAIN_CONFIG: { id: 1, name: 'Ethereum' },
	wagmiConfig: {}
}));

async function importRpcHealth() {
	const { rpcHealth } = await import('#lib/state/sources/rpcHealth.svelte.js');
	return rpcHealth;
}

describe('rpcHealth', () => {
	beforeEach(() => {
		vi.clearAllMocks();
		vi.useFakeTimers();
		vi.resetModules();
	});

	afterEach(() => {
		vi.useRealTimers();
	});

	describe('initialization', () => {
		it('starts healthy', async () => {
			const rpcHealth = await importRpcHealth();

			expect(rpcHealth.isDown).toBe(false);
			expect(rpcHealth.loading).toBe(false);
		});
	});

	describe('checkRpcHealth', () => {
		it('flips isDown on failure', async () => {
			const rpcHealth = await importRpcHealth();
			mockGetBlockNumber.mockRejectedValueOnce(new Error('fetch failed'));

			await rpcHealth.checkRpcHealth();

			expect(rpcHealth.isDown).toBe(true);
			expect(rpcHealth.loading).toBe(false);
		});

		it('goes down on a rejection that is not an Error', async () => {
			const rpcHealth = await importRpcHealth();
			mockGetBlockNumber.mockRejectedValueOnce('boom');

			await rpcHealth.checkRpcHealth();

			expect(rpcHealth.isDown).toBe(true);
		});

		it('clears isDown on recovery', async () => {
			const rpcHealth = await importRpcHealth();
			mockGetBlockNumber.mockRejectedValueOnce(new Error('down')).mockResolvedValueOnce(456n);

			await rpcHealth.checkRpcHealth();
			expect(rpcHealth.isDown).toBe(true);

			await rpcHealth.checkRpcHealth();
			expect(rpcHealth.isDown).toBe(false);
		});

		it('reports loading while a check is in flight', async () => {
			const rpcHealth = await importRpcHealth();

			let resolveCheck!: (value: bigint) => void;
			mockGetBlockNumber.mockReturnValueOnce(
				new Promise<bigint>((resolve) => (resolveCheck = resolve))
			);

			const pending = rpcHealth.checkRpcHealth();
			expect(rpcHealth.loading).toBe(true);

			resolveCheck(1n);
			await pending;
			expect(rpcHealth.loading).toBe(false);
		});

		it('ignores a stale poll that settles after a newer one', async () => {
			const rpcHealth = await importRpcHealth();

			let resolveA!: (value: bigint) => void;
			let rejectB!: (reason: Error) => void;
			mockGetBlockNumber
				.mockReturnValueOnce(new Promise<bigint>((resolve) => (resolveA = resolve)))
				.mockReturnValueOnce(new Promise<bigint>((_, reject) => (rejectB = reject)));

			const pendingA = rpcHealth.checkRpcHealth(); // older poll, seq 1
			const pendingB = rpcHealth.checkRpcHealth(); // newer poll, seq 2

			// The newer poll fails first and flips isDown
			rejectB(new Error('down'));
			await pendingB;
			expect(rpcHealth.isDown).toBe(true);

			// The older poll resolves afterward — it must NOT clear the fresh state
			resolveA(123n);
			await pendingA;
			expect(rpcHealth.isDown).toBe(true);
		});

		it('ignores a stale failure, and a stale poll does not end the newer one’s loading', async () => {
			const rpcHealth = await importRpcHealth();
			vi.spyOn(console, 'error').mockImplementation(() => {});
			let rejectA!: (reason: Error) => void;
			let resolveB!: (value: bigint) => void;
			mockGetBlockNumber
				.mockReturnValueOnce(new Promise<bigint>((_, reject) => (rejectA = reject)))
				.mockReturnValueOnce(new Promise<bigint>((resolve) => (resolveB = resolve)));

			const pendingA = rpcHealth.checkRpcHealth();
			const pendingB = rpcHealth.checkRpcHealth();

			rejectA(new Error('down'));
			await pendingA;
			expect(rpcHealth.isDown).toBe(false);
			expect(rpcHealth.loading).toBe(true);

			resolveB(5n);
			await pendingB;
			expect(rpcHealth.loading).toBe(false);
			expect(rpcHealth.isDown).toBe(false);
		});
	});

	describe('startAutoRefresh', () => {
		// It read the block number every 10 s, which moves every 12
		it('checks immediately and then once a block', async () => {
			const rpcHealth = await importRpcHealth();
			mockGetBlockNumber.mockResolvedValue(1n);

			const stop = rpcHealth.startAutoRefresh();
			expect(mockGetBlockNumber).toHaveBeenCalledTimes(1);

			await vi.advanceTimersByTimeAsync(BLOCK_TIME_MS - 1);
			expect(mockGetBlockNumber).toHaveBeenCalledTimes(1);

			await vi.advanceTimersByTimeAsync(1);
			expect(mockGetBlockNumber).toHaveBeenCalledTimes(2);

			stop();
		});

		it('flips isDown on an error tick and clears on the next success', async () => {
			const rpcHealth = await importRpcHealth();
			mockGetBlockNumber
				.mockResolvedValueOnce(1n)
				.mockRejectedValueOnce(new Error('blip'))
				.mockResolvedValueOnce(2n);

			const stop = rpcHealth.startAutoRefresh();
			await vi.advanceTimersByTimeAsync(0);
			expect(rpcHealth.isDown).toBe(false);

			await vi.advanceTimersByTimeAsync(BLOCK_TIME_MS);
			expect(rpcHealth.isDown).toBe(true);

			await vi.advanceTimersByTimeAsync(BLOCK_TIME_MS);
			expect(rpcHealth.isDown).toBe(false);

			stop();
		});

		it('stops polling after cleanup', async () => {
			const rpcHealth = await importRpcHealth();
			mockGetBlockNumber.mockResolvedValue(1n);

			const stop = rpcHealth.startAutoRefresh();
			stop();

			await vi.advanceTimersByTimeAsync(3 * BLOCK_TIME_MS);
			expect(mockGetBlockNumber).toHaveBeenCalledTimes(1);
		});
	});

	describe('what the app’s own reads say', () => {
		async function started() {
			const rpcHealth = await importRpcHealth();
			const status = await import('#lib/internals/web3/rpcStatus.js');
			return { rpcHealth, status, stop: rpcHealth.startAutoRefresh() };
		}

		it('skips a tick when the RPC answered a request within the block', async () => {
			mockGetBlockNumber.mockResolvedValue(1n);
			const { status, stop } = await started();

			await vi.advanceTimersByTimeAsync(5000);
			status.reportRpcAnswered();
			await vi.advanceTimersByTimeAsync(BLOCK_TIME_MS - 5000); // the tick at 12s: answered 7s ago
			expect(mockGetBlockNumber).toHaveBeenCalledTimes(1);

			await vi.advanceTimersByTimeAsync(BLOCK_TIME_MS); // the tick at 24s: answered 19s ago
			expect(mockGetBlockNumber).toHaveBeenCalledTimes(2);
			stop();
		});

		it('checks on a tick when the RPC has answered nothing', async () => {
			mockGetBlockNumber.mockResolvedValue(1n);
			const { stop } = await started();

			await vi.advanceTimersByTimeAsync(BLOCK_TIME_MS);

			expect(mockGetBlockNumber).toHaveBeenCalledTimes(2);
			stop();
		});

		it('clears isDown when the RPC answers a request', async () => {
			mockGetBlockNumber.mockRejectedValueOnce(new Error('down'));
			const { rpcHealth, status, stop } = await started();
			await vi.advanceTimersByTimeAsync(0);
			expect(rpcHealth.isDown).toBe(true);

			status.reportRpcAnswered();

			expect(rpcHealth.isDown).toBe(false);
			stop();
		});

		it('does not count an answer as fresh once it is a whole block old', async () => {
			mockGetBlockNumber.mockResolvedValue(1n);
			const { status, stop } = await started();
			status.reportRpcAnswered();

			await vi.advanceTimersByTimeAsync(BLOCK_TIME_MS);

			expect(mockGetBlockNumber).toHaveBeenCalledTimes(2);
			stop();
		});

		it('checks at once when a request fails to reach the RPC, 5s after the last check', async () => {
			mockGetBlockNumber.mockResolvedValue(1n);
			const { status, stop } = await started();
			await vi.advanceTimersByTimeAsync(4999);
			status.reportRpcFailed();
			expect(mockGetBlockNumber).toHaveBeenCalledTimes(1);

			await vi.advanceTimersByTimeAsync(1);
			status.reportRpcFailed();

			expect(mockGetBlockNumber).toHaveBeenCalledTimes(2);
			stop();
		});

		it('does not check again while a slow check is still running', async () => {
			mockGetBlockNumber.mockReturnValueOnce(new Promise(() => {}));
			const { status, stop } = await started();
			await vi.advanceTimersByTimeAsync(6000);

			status.reportRpcFailed();

			expect(mockGetBlockNumber).toHaveBeenCalledTimes(1);
			stop();
		});

		it('does not check again straight after a check, or while one is running', async () => {
			let resolveCheck!: (value: bigint) => void;
			mockGetBlockNumber.mockReturnValueOnce(
				new Promise<bigint>((resolve) => (resolveCheck = resolve))
			);
			const { status, stop } = await started();

			status.reportRpcFailed(); // the first check is still running
			resolveCheck(1n);
			await vi.advanceTimersByTimeAsync(0);
			status.reportRpcFailed(); // it ended just now
			await vi.advanceTimersByTimeAsync(4000);
			status.reportRpcFailed();

			expect(mockGetBlockNumber).toHaveBeenCalledTimes(1);
			stop();
		});

		it('stops listening after cleanup', async () => {
			mockGetBlockNumber.mockRejectedValueOnce(new Error('down')).mockResolvedValue(1n);
			const { rpcHealth, status, stop } = await started();
			await vi.advanceTimersByTimeAsync(6000);
			stop();

			status.reportRpcAnswered();
			status.reportRpcFailed();

			expect(rpcHealth.isDown).toBe(true);
			expect(mockGetBlockNumber).toHaveBeenCalledTimes(1);
		});
	});
});

import { describe, it, expect, beforeEach, vi, afterEach } from 'vitest';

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

async function importStore() {
	const { rpcHealth } = await import('#lib/stores/rpcHealth.svelte.js');
	return rpcHealth;
}

describe('RpcHealthStore Integration', () => {
	beforeEach(() => {
		vi.clearAllMocks();
		vi.useFakeTimers();
		vi.resetModules();
	});

	afterEach(() => {
		vi.useRealTimers();
	});

	describe('initialization', () => {
		it('starts healthy with no data', async () => {
			const rpcHealth = await importStore();

			expect(rpcHealth.isDown).toBe(false);
			expect(rpcHealth.lastBlockNumber).toBeNull();
			expect(rpcHealth.loading).toBe(false);
			expect(rpcHealth.error).toBeNull();
			expect(rpcHealth.lastUpdated).toBeNull();
		});
	});

	describe('checkRpcHealth', () => {
		it('records the block number on success', async () => {
			const rpcHealth = await importStore();
			mockGetBlockNumber.mockResolvedValueOnce(123n);

			await rpcHealth.checkRpcHealth();

			expect(rpcHealth.lastBlockNumber).toBe(123n);
			expect(rpcHealth.isDown).toBe(false);
			expect(rpcHealth.error).toBeNull();
			expect(rpcHealth.lastUpdated).toBeInstanceOf(Date);
			expect(rpcHealth.loading).toBe(false);
		});

		it('flips isDown on failure', async () => {
			const rpcHealth = await importStore();
			mockGetBlockNumber.mockRejectedValueOnce(new Error('fetch failed'));

			await rpcHealth.checkRpcHealth();

			expect(rpcHealth.isDown).toBe(true);
			expect(rpcHealth.error?.message).toBe('fetch failed');
			expect(rpcHealth.loading).toBe(false);
		});

		it('wraps non-Error rejections', async () => {
			const rpcHealth = await importStore();
			mockGetBlockNumber.mockRejectedValueOnce('boom');

			await rpcHealth.checkRpcHealth();

			expect(rpcHealth.isDown).toBe(true);
			expect(rpcHealth.error?.message).toBe('RPC connection error');
		});

		it('keeps the previous block number on failure', async () => {
			const rpcHealth = await importStore();
			mockGetBlockNumber.mockResolvedValueOnce(123n).mockRejectedValueOnce(new Error('down'));

			await rpcHealth.checkRpcHealth();
			await rpcHealth.checkRpcHealth();

			expect(rpcHealth.lastBlockNumber).toBe(123n);
			expect(rpcHealth.isDown).toBe(true);
		});

		it('clears isDown on recovery', async () => {
			const rpcHealth = await importStore();
			mockGetBlockNumber.mockRejectedValueOnce(new Error('down')).mockResolvedValueOnce(456n);

			await rpcHealth.checkRpcHealth();
			expect(rpcHealth.isDown).toBe(true);

			await rpcHealth.checkRpcHealth();
			expect(rpcHealth.isDown).toBe(false);
			expect(rpcHealth.error).toBeNull();
			expect(rpcHealth.lastBlockNumber).toBe(456n);
		});

		it('reports loading while a check is in flight', async () => {
			const rpcHealth = await importStore();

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
			const rpcHealth = await importStore();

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
			expect(rpcHealth.lastBlockNumber).toBeNull();
		});

		it('ignores a stale failure, and a stale poll does not end the newer one’s loading', async () => {
			const rpcHealth = await importStore();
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
			expect(rpcHealth.lastBlockNumber).toBe(5n);
			expect(rpcHealth.isDown).toBe(false);
		});
	});

	describe('startAutoRefresh', () => {
		it('checks immediately and then on each interval', async () => {
			const rpcHealth = await importStore();
			mockGetBlockNumber.mockResolvedValue(1n);

			const stop = rpcHealth.startAutoRefresh(10000);
			expect(mockGetBlockNumber).toHaveBeenCalledTimes(1);

			await vi.advanceTimersByTimeAsync(9000);
			expect(mockGetBlockNumber).toHaveBeenCalledTimes(1);

			await vi.advanceTimersByTimeAsync(1000);
			expect(mockGetBlockNumber).toHaveBeenCalledTimes(2);

			stop();
		});

		it('flips isDown on an error tick and clears on the next success', async () => {
			const rpcHealth = await importStore();
			mockGetBlockNumber
				.mockResolvedValueOnce(1n)
				.mockRejectedValueOnce(new Error('blip'))
				.mockResolvedValueOnce(2n);

			const stop = rpcHealth.startAutoRefresh(10000);
			await vi.advanceTimersByTimeAsync(0);
			expect(rpcHealth.isDown).toBe(false);

			await vi.advanceTimersByTimeAsync(10000);
			expect(rpcHealth.isDown).toBe(true);

			await vi.advanceTimersByTimeAsync(10000);
			expect(rpcHealth.isDown).toBe(false);
			expect(rpcHealth.lastBlockNumber).toBe(2n);

			stop();
		});

		it('stops polling after cleanup', async () => {
			const rpcHealth = await importStore();
			mockGetBlockNumber.mockResolvedValue(1n);

			const stop = rpcHealth.startAutoRefresh(10000);
			stop();

			await vi.advanceTimersByTimeAsync(30000);
			expect(mockGetBlockNumber).toHaveBeenCalledTimes(1);
		});

		it('defaults to a 10 second interval', async () => {
			const rpcHealth = await importStore();
			mockGetBlockNumber.mockResolvedValue(1n);

			const stop = rpcHealth.startAutoRefresh();
			await vi.advanceTimersByTimeAsync(9999);
			expect(mockGetBlockNumber).toHaveBeenCalledTimes(1);
			await vi.advanceTimersByTimeAsync(1);
			expect(mockGetBlockNumber).toHaveBeenCalledTimes(2);
			stop();
		});
	});

	describe('what the app’s own reads say', () => {
		async function started(intervalMs = 10000) {
			const rpcHealth = await importStore();
			const status = await import('#lib/internals/web3/rpcStatus.js');
			return { rpcHealth, status, stop: rpcHealth.startAutoRefresh(intervalMs) };
		}

		it('skips a tick when the RPC answered a request within the interval', async () => {
			mockGetBlockNumber.mockResolvedValue(1n);
			const { status, stop } = await started();

			await vi.advanceTimersByTimeAsync(5000);
			status.reportRpcAnswered();
			await vi.advanceTimersByTimeAsync(5000); // the tick at 10s: answered 5s ago
			expect(mockGetBlockNumber).toHaveBeenCalledTimes(1);

			await vi.advanceTimersByTimeAsync(10000); // the tick at 20s: answered 15s ago
			expect(mockGetBlockNumber).toHaveBeenCalledTimes(2);
			stop();
		});

		it('checks on a tick when the RPC has answered nothing', async () => {
			mockGetBlockNumber.mockResolvedValue(1n);
			const { stop } = await started();

			await vi.advanceTimersByTimeAsync(10000);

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
			expect(rpcHealth.error).toBeNull();
			stop();
		});

		it('does not count an answer as fresh once it is a whole interval old', async () => {
			mockGetBlockNumber.mockResolvedValue(1n);
			const { status, stop } = await started();
			status.reportRpcAnswered();

			await vi.advanceTimersByTimeAsync(10000);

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

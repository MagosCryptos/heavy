import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';

// Live-getter mock so a test can toggle the configured URL (empty = feature off).
const state = { url: 'https://safe.example/api' };
vi.mock('#lib/web3/env.js', () => ({
	get SAFE_API_URL() {
		return state.url;
	}
}));

const SAFE_ADDRESS = '0x1234567890123456789012345678901234567890' as const;
const SAFE_TX_HASH = ('0x' + 'a'.repeat(64)) as `0x${string}`;
const MINED_HASH = '0x' + '1'.repeat(64);

function jsonResponse(body: unknown, status = 200): Response {
	return {
		ok: status >= 200 && status < 300,
		status,
		json: async () => body
	} as unknown as Response;
}

let fetchMock: ReturnType<typeof vi.fn>;

describe('safe transaction service client', () => {
	beforeEach(() => {
		vi.resetModules();
		state.url = 'https://safe.example/api';
		fetchMock = vi.fn();
		vi.stubGlobal('fetch', fetchMock);
	});

	afterEach(() => {
		vi.unstubAllGlobals();
	});

	describe('getSafeStatus', () => {
		it('returns null for a non-Safe address (404)', async () => {
			fetchMock.mockResolvedValueOnce(jsonResponse(null, 404));
			const { getSafeStatus } = await import('#lib/web3/safe.js');
			expect(await getSafeStatus(SAFE_ADDRESS)).toBeNull();
		});

		it('parses a Safe status on 200', async () => {
			fetchMock.mockResolvedValueOnce(
				jsonResponse({
					address: SAFE_ADDRESS,
					threshold: 2,
					owners: [SAFE_ADDRESS],
					version: '1.3.0'
				})
			);
			const { getSafeStatus } = await import('#lib/web3/safe.js');
			const status = await getSafeStatus(SAFE_ADDRESS);
			expect(status).toEqual({ address: SAFE_ADDRESS, threshold: 2, owners: [SAFE_ADDRESS] });
			expect(fetchMock).toHaveBeenCalledWith(
				`https://safe.example/api/v1/safes/${SAFE_ADDRESS}`,
				expect.objectContaining({ method: 'GET' })
			);
		});

		it('throws on a non-404 error response', async () => {
			fetchMock.mockResolvedValueOnce(jsonResponse(null, 500));
			const { getSafeStatus } = await import('#lib/web3/safe.js');
			await expect(getSafeStatus(SAFE_ADDRESS)).rejects.toThrow();
		});

		it('throws on a malformed body', async () => {
			fetchMock.mockResolvedValueOnce(jsonResponse({ address: SAFE_ADDRESS })); // missing threshold/owners
			const { getSafeStatus } = await import('#lib/web3/safe.js');
			await expect(getSafeStatus(SAFE_ADDRESS)).rejects.toThrow(/malformed/i);
		});

		it('is a no-op (null, no fetch) when the URL is unset', async () => {
			state.url = '';
			const { getSafeStatus } = await import('#lib/web3/safe.js');
			expect(await getSafeStatus(SAFE_ADDRESS)).toBeNull();
			expect(fetchMock).not.toHaveBeenCalled();
		});
	});

	describe('waitForSafeTransaction', () => {
		it('resolves immediately when the transaction is already executed', async () => {
			fetchMock.mockResolvedValueOnce(jsonResponse({ transactionHash: MINED_HASH }));
			const { waitForSafeTransaction } = await import('#lib/web3/safe.js');
			expect(await waitForSafeTransaction(SAFE_TX_HASH)).toBe(MINED_HASH);
		});

		it('polls (swallowing a null then a transient error) until executed', async () => {
			vi.useFakeTimers();
			fetchMock
				.mockResolvedValueOnce(jsonResponse({ transactionHash: null })) // pending
				.mockRejectedValueOnce(new Error('network blip')) // transient
				.mockResolvedValueOnce(jsonResponse({ transactionHash: MINED_HASH })); // executed
			const { waitForSafeTransaction } = await import('#lib/web3/safe.js');

			const promise = waitForSafeTransaction(SAFE_TX_HASH);
			// Drain the two 2s poll intervals.
			await vi.advanceTimersByTimeAsync(2000);
			await vi.advanceTimersByTimeAsync(2000);
			expect(await promise).toBe(MINED_HASH);
			vi.useRealTimers();
		});

		it('throws when the URL is unset', async () => {
			state.url = '';
			const { waitForSafeTransaction } = await import('#lib/web3/safe.js');
			await expect(waitForSafeTransaction(SAFE_TX_HASH)).rejects.toThrow(/not configured/i);
		});
	});
});

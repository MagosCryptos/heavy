import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { decodeFunctionData, encodeFunctionResult, multicall3Abi, parseAbi, type Hex } from 'viem';
import { NETWORK_TIMEOUT_MS } from '#lib/utils/timing.js';

// Live-getter mock so a test can toggle the configured URL (empty = feature off).
const state = { url: 'https://safe.example/api' };
vi.mock('#lib/internals/web3/env.js', () => ({
	get SAFE_API_URL() {
		return state.url;
	}
}));

const MULTICALL3 = '0xcA11bde05977b3631167028862bE2a173976CA11';
vi.mock('#lib/internals/web3/config.js', () => ({
	wagmiConfig: { id: 'read-config' },
	chain: { contracts: { multicall3: { address: MULTICALL3 } } }
}));

const chainMock = vi.hoisted(() => ({ getBytecode: vi.fn(), call: vi.fn() }));
vi.mock('@wagmi/core', () => chainMock);

const SAFE_ADDRESS = '0x1234567890123456789012345678901234567890' as const;
const SAFE_TX_HASH = ('0x' + 'a'.repeat(64)) as `0x${string}`;
const MINED_HASH = '0x' + '1'.repeat(64);
const { SAFE_CHECK_FAILED_MESSAGE, SAFE_UNSUPPORTED_MESSAGE } =
	await import('#lib/internals/web3/wallet/safeMessages.js');

function jsonResponse(body: unknown, status = 200): Response {
	return {
		ok: status >= 200 && status < 300,
		status,
		json: async () => body
	} as unknown as Response;
}

let fetchMock: ReturnType<typeof vi.fn>;

const safeAbi = parseAbi([
	'function getThreshold() view returns (uint256)',
	'function getOwners() view returns (address[])'
]);
const OWNER_A = '0x000000000000000000000000000000000000000a';
const OWNER_B = '0x000000000000000000000000000000000000000b';
const SAFE_PROXY_CODE = '0x608060405273ffffffffffffffffffffffffffffffffffffffff600054167fa619486e';
// An EOA delegating under EIP-7702: 0xef0100 and the delegate's address
const DELEGATED_EOA_CODE = '0xef01005a7fc11397e9a8ad41bf10bf13f22b0a63f96f6d';

type Answer = { success: boolean; returnData: Hex };
const threshold = (n: bigint): Answer => ({
	success: true,
	returnData: encodeFunctionResult({ abi: safeAbi, functionName: 'getThreshold', result: n })
});
const owners = (list: `0x${string}`[]): Answer => ({
	success: true,
	returnData: encodeFunctionResult({ abi: safeAbi, functionName: 'getOwners', result: list })
});
// A revert whose data would read as an answer: only the success flag tells
// them apart
const reverting = (answer: Answer): Answer => ({ ...answer, success: false });
const empty: Answer = { success: true, returnData: '0x' };

/** Multicall3's answer to an aggregate3 of getThreshold and getOwners */
function aggregate3(first: Answer, second: Answer) {
	return {
		data: encodeFunctionResult({
			abi: multicall3Abi,
			functionName: 'aggregate3',
			result: [first, second]
		})
	};
}

describe('Safe support', () => {
	beforeEach(() => {
		vi.resetModules();
		state.url = 'https://safe.example/api';
		fetchMock = vi.fn();
		vi.stubGlobal('fetch', fetchMock);
	});

	afterEach(() => {
		vi.unstubAllGlobals();
	});

	describe('isSafeAccount', () => {
		beforeEach(() => {
			chainMock.getBytecode.mockReset();
			chainMock.call.mockReset();
		});

		async function isSafeAccount(address = SAFE_ADDRESS) {
			const safe = await import('#lib/internals/web3/wallet/safe.js');
			return safe.isSafeAccount(address);
		}

		it('takes an account with no code for an ordinary wallet, without calling it', async () => {
			chainMock.getBytecode.mockResolvedValue(undefined);
			expect(await isSafeAccount()).toBe(false);
			expect(chainMock.getBytecode).toHaveBeenCalledWith(
				{ id: 'read-config' },
				{ address: SAFE_ADDRESS }
			);
			expect(chainMock.call).not.toHaveBeenCalled();
		});

		// It signs its own transactions; its delegate's code may even be a Safe's
		it('takes an EIP-7702 delegated EOA for an ordinary wallet', async () => {
			chainMock.getBytecode.mockResolvedValue(DELEGATED_EOA_CODE);
			expect(await isSafeAccount()).toBe(false);
			expect(chainMock.call).not.toHaveBeenCalled();
		});

		it("asks the account's code for its threshold and owners through Multicall3", async () => {
			chainMock.getBytecode.mockResolvedValue(SAFE_PROXY_CODE);
			chainMock.call.mockResolvedValue(aggregate3(threshold(2n), owners([OWNER_A, OWNER_B])));

			expect(await isSafeAccount()).toBe(true);

			const [config, request] = chainMock.call.mock.calls[0]!;
			expect(config).toEqual({ id: 'read-config' });
			expect(request.to).toBe(MULTICALL3);
			const { functionName, args } = decodeFunctionData({ abi: multicall3Abi, data: request.data });
			expect(functionName).toBe('aggregate3');
			const calls = args![0] as readonly { target: string; allowFailure: boolean; callData: Hex }[];
			expect(calls.map((c) => [c.target, c.allowFailure])).toEqual([
				[SAFE_ADDRESS, true],
				[SAFE_ADDRESS, true]
			]);
			expect(
				calls.map((c) => decodeFunctionData({ abi: safeAbi, data: c.callData }).functionName)
			).toEqual(['getThreshold', 'getOwners']);
		});

		it.each([
			['getThreshold reverts', aggregate3(reverting(threshold(1n)), owners([OWNER_A]))],
			['getOwners reverts', aggregate3(threshold(1n), reverting(owners([OWNER_A])))],
			// A contract whose fallback accepts any call and returns nothing
			['both return nothing', aggregate3(empty, empty)],
			['the threshold is zero', aggregate3(threshold(0n), owners([OWNER_A]))],
			['the threshold exceeds the owners', aggregate3(threshold(2n), owners([OWNER_A]))]
		])('takes a contract for an ordinary wallet when %s', async (_case, answer) => {
			chainMock.getBytecode.mockResolvedValue(SAFE_PROXY_CODE);
			chainMock.call.mockResolvedValue(answer);
			expect(await isSafeAccount()).toBe(false);
		});

		// viem reports an internal RPC error as a revert, so a revert of the
		// call itself must not read as "not a Safe"
		it('throws when the Multicall3 call fails, instead of guessing', async () => {
			chainMock.getBytecode.mockResolvedValue(SAFE_PROXY_CODE);
			chainMock.call.mockRejectedValue(new Error('internal error'));
			await expect(isSafeAccount()).rejects.toThrow(SAFE_CHECK_FAILED_MESSAGE);
		});

		it('throws when Multicall3 returns nothing', async () => {
			chainMock.getBytecode.mockResolvedValue(SAFE_PROXY_CODE);
			chainMock.call.mockResolvedValue({ data: undefined });
			await expect(isSafeAccount()).rejects.toThrow(SAFE_CHECK_FAILED_MESSAGE);
		});

		it("throws when the account's code can't be read", async () => {
			chainMock.getBytecode.mockRejectedValue(new Error('fetch failed'));
			await expect(isSafeAccount()).rejects.toThrow(SAFE_CHECK_FAILED_MESSAGE);
		});

		// Nothing could follow its proposals to the transactions that execute them
		it('refuses a Safe when no Safe Transaction Service is set up', async () => {
			state.url = '';
			chainMock.getBytecode.mockResolvedValue(SAFE_PROXY_CODE);
			chainMock.call.mockResolvedValue(aggregate3(threshold(1n), owners([OWNER_A])));
			await expect(isSafeAccount()).rejects.toThrow(SAFE_UNSUPPORTED_MESSAGE);
		});

		it('still takes an ordinary wallet for one with no Safe Transaction Service', async () => {
			state.url = '';
			chainMock.getBytecode.mockResolvedValue(undefined);
			expect(await isSafeAccount()).toBe(false);
		});
	});

	// Decides whether staking asks for a permit, which only a key's own
	// signature passes
	describe('isPlainAccount', () => {
		beforeEach(() => {
			chainMock.getBytecode.mockReset();
		});

		async function isPlainAccount() {
			const safe = await import('#lib/internals/web3/wallet/safe.js');
			return safe.isPlainAccount(SAFE_ADDRESS);
		}

		it('takes an account with no code, or an EIP-7702 delegation, for a plain one', async () => {
			for (const code of [undefined, '0x', DELEGATED_EOA_CODE]) {
				chainMock.getBytecode.mockResolvedValue(code);
				expect(await isPlainAccount()).toBe(true);
			}
			expect(chainMock.getBytecode).toHaveBeenCalledWith(
				{ id: 'read-config' },
				{ address: SAFE_ADDRESS }
			);
		});

		it('takes an account with contract code for a contract, even one that starts like a delegation', async () => {
			for (const code of [SAFE_PROXY_CODE, `${DELEGATED_EOA_CODE}00`]) {
				chainMock.getBytecode.mockResolvedValue(code);
				expect(await isPlainAccount()).toBe(false);
			}
		});

		it("throws when the code can't be read", async () => {
			chainMock.getBytecode.mockRejectedValue(new Error('RPC unavailable'));
			await expect(isPlainAccount()).rejects.toThrow('RPC unavailable');
		});
	});

	describe('waitForSafeTransaction', () => {
		it('resolves immediately when the transaction is already executed', async () => {
			fetchMock.mockResolvedValueOnce(jsonResponse({ transactionHash: MINED_HASH }));
			const { waitForSafeTransaction } = await import('#lib/internals/web3/wallet/safe.js');
			expect(await waitForSafeTransaction(SAFE_TX_HASH)).toBe(MINED_HASH);
		});

		it('polls (swallowing a null then a transient error) until executed', async () => {
			vi.useFakeTimers();
			fetchMock
				.mockResolvedValueOnce(jsonResponse({ transactionHash: null })) // pending
				.mockRejectedValueOnce(new Error('network blip')) // transient
				.mockResolvedValueOnce(jsonResponse({ transactionHash: MINED_HASH })); // executed
			const { waitForSafeTransaction } = await import('#lib/internals/web3/wallet/safe.js');

			const promise = waitForSafeTransaction(SAFE_TX_HASH);
			// Drain the two 2s poll intervals.
			await vi.advanceTimersByTimeAsync(2000);
			await vi.advanceTimersByTimeAsync(2000);
			expect(await promise).toBe(MINED_HASH);
			vi.useRealTimers();
		});

		// Its own copy of the request timeout went with the others (utils/timing.ts)
		it('gives up on a request the service doesn’t answer, and asks again', async () => {
			vi.useFakeTimers();
			vi.spyOn(console, 'warn').mockImplementation(() => {});
			fetchMock
				.mockImplementationOnce(
					(_url: string, init: RequestInit) =>
						new Promise((_resolve, reject) => {
							init.signal?.addEventListener('abort', () => reject(init.signal?.reason));
						})
				)
				.mockResolvedValueOnce(jsonResponse({ transactionHash: MINED_HASH }));
			const { waitForSafeTransaction } = await import('#lib/internals/web3/wallet/safe.js');

			const promise = waitForSafeTransaction(SAFE_TX_HASH);
			await vi.advanceTimersByTimeAsync(NETWORK_TIMEOUT_MS + 2000 - 1);
			expect(fetchMock).toHaveBeenCalledTimes(1);
			// the timeout, then the poll's 2 s
			await vi.advanceTimersByTimeAsync(1);

			expect(fetchMock).toHaveBeenCalledTimes(2);
			expect(await promise).toBe(MINED_HASH);
			vi.useRealTimers();
		});

		it('throws when the URL is unset', async () => {
			state.url = '';
			const { waitForSafeTransaction } = await import('#lib/internals/web3/wallet/safe.js');
			await expect(waitForSafeTransaction(SAFE_TX_HASH)).rejects.toThrow(/not configured/i);
		});

		// A dismissed flow went on polling every 2 seconds until the page closed
		it('stops polling once the signal aborts', async () => {
			vi.useFakeTimers();
			fetchMock.mockImplementation(async () => jsonResponse({ transactionHash: null }));
			const { waitForSafeTransaction } = await import('#lib/internals/web3/wallet/safe.js');

			const controller = new AbortController();
			const outcome = waitForSafeTransaction(SAFE_TX_HASH, controller.signal).then(
				() => 'resolved',
				(e: unknown) => e
			);
			await vi.advanceTimersByTimeAsync(2000);
			expect(fetchMock).toHaveBeenCalledTimes(2);

			const reason = new Error('dismissed');
			controller.abort(reason);
			await vi.advanceTimersByTimeAsync(10000);

			expect(fetchMock).toHaveBeenCalledTimes(2);
			expect(await outcome).toBe(reason);
			vi.useRealTimers();
		});

		it('cancels the request in flight when the signal aborts', async () => {
			// Like the real fetch: hangs until its own signal aborts
			fetchMock.mockImplementation(
				(_url: string, init: RequestInit) =>
					new Promise((_resolve, reject) => {
						init.signal?.addEventListener('abort', () => reject(init.signal?.reason));
					})
			);
			const { waitForSafeTransaction } = await import('#lib/internals/web3/wallet/safe.js');

			const controller = new AbortController();
			const outcome = waitForSafeTransaction(SAFE_TX_HASH, controller.signal).then(
				() => 'resolved',
				(e: unknown) => e
			);
			const reason = new Error('dismissed');
			controller.abort(reason);

			expect(await outcome).toBe(reason);
			expect(fetchMock).toHaveBeenCalledTimes(1);
		});
	});
});

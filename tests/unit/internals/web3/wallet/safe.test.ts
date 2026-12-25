import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { decodeFunctionData, encodeFunctionResult, parseAbi, type Hex } from 'viem';
import { BLOCK_TIME_MS, NETWORK_TIMEOUT_MS } from '#lib/utils/timing.js';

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

// The head the web3state layer reads at, which the read of the Safe names
const HEAD = { number: 1n, hash: `0x${'0'.repeat(63)}1` } as const;
const chainMock = vi.hoisted(() => ({
	getCode: vi.fn(),
	// Multicall3's aggregate3, read as a call of the layer's
	readContract: vi.fn(),
	getBlock: async () => ({ number: 1n, hash: `0x${'0'.repeat(63)}1` }),
	getTransaction: vi.fn()
}));
// What the Safe module asks wagmi itself, beside the layer: a transaction by its hash
vi.mock('@wagmi/core', () => ({ getTransaction: chainMock.getTransaction }));
// What the layer reads through, on the client of the config the setup told it
vi.mock('viem/actions', async (importOriginal) => ({
	...(await importOriginal<typeof import('viem/actions')>()),
	getCode: chainMock.getCode,
	readContract: chainMock.readContract,
	getBlock: chainMock.getBlock
}));

const SAFE_ADDRESS = '0x1234567890123456789012345678901234567890' as const;
const SAFE_TX_HASH = ('0x' + 'a'.repeat(64)) as `0x${string}`;
const MINED_HASH = '0x' + '1'.repeat(64);
const {
	SAFE_CHECK_FAILED_MESSAGE,
	SAFE_SERVICE_REFUSED_MESSAGE,
	SAFE_SILENT_VERSION_MESSAGE,
	SAFE_UNSUPPORTED_MESSAGE
} = await import('#lib/internals/web3/wallet/safeMessages.js');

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
	'function getOwners() view returns (address[])',
	'function VERSION() view returns (string)'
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
const version = (text: string): Answer => ({
	success: true,
	returnData: encodeFunctionResult({ abi: safeAbi, functionName: 'VERSION', result: text })
});
// A revert whose data would read as an answer: only the success flag tells
// them apart
const reverting = (answer: Answer): Answer => ({ ...answer, success: false });
const empty: Answer = { success: true, returnData: '0x' };

/** Multicall3's answer to an aggregate3 of getThreshold, getOwners and VERSION */
function aggregate3(first: Answer, second: Answer, third = version('1.4.1')) {
	return [first, second, third];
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
			chainMock.getCode.mockReset();
			chainMock.readContract.mockReset();
		});

		async function isSafeAccount(address = SAFE_ADDRESS) {
			const safe = await import('#lib/internals/web3/wallet/safe.js');
			return safe.isSafeAccount(address);
		}

		it('takes an account with no code for an ordinary wallet, without calling it', async () => {
			chainMock.getCode.mockResolvedValue(undefined);
			expect(await isSafeAccount()).toBe(false);
			expect(chainMock.getCode).toHaveBeenCalledWith(
				expect.anything(),
				expect.objectContaining({ address: SAFE_ADDRESS })
			);
			expect(chainMock.readContract).not.toHaveBeenCalled();
		});

		// It signs its own transactions; its delegate's code may even be a Safe's
		it('takes an EIP-7702 delegated EOA for an ordinary wallet', async () => {
			chainMock.getCode.mockResolvedValue(DELEGATED_EOA_CODE);
			expect(await isSafeAccount()).toBe(false);
			expect(chainMock.readContract).not.toHaveBeenCalled();
		});

		it("asks the account's code for its threshold, owners and version through Multicall3", async () => {
			chainMock.getCode.mockResolvedValue(SAFE_PROXY_CODE);
			chainMock.readContract.mockResolvedValue(
				aggregate3(threshold(2n), owners([OWNER_A, OWNER_B]))
			);

			expect(await isSafeAccount()).toBe(true);

			const [, request] = chainMock.readContract.mock.calls[0]!;
			expect(request.address).toBe(MULTICALL3);
			expect(request.functionName).toBe('aggregate3');
			// At the block the layer's other reads are made at, not at `latest`
			expect(request).toMatchObject({ blockHash: HEAD.hash, requireCanonical: true });
			const calls = request.args[0] as readonly {
				target: string;
				allowFailure: boolean;
				callData: Hex;
			}[];
			expect(calls.map((c) => [c.target, c.allowFailure])).toEqual([
				[SAFE_ADDRESS, true],
				[SAFE_ADDRESS, true],
				[SAFE_ADDRESS, true]
			]);
			expect(
				calls.map((c) => decodeFunctionData({ abi: safeAbi, data: c.callData }).functionName)
			).toEqual(['getThreshold', 'getOwners', 'VERSION']);
		});

		// Before 1.1.0 a Safe emits nothing as it executes (its singletons' code
		// holds the topic of ExecutionFailed alone; mainnet asked, 2026-12-21).
		// Every step it carried out was said to have failed, and Retry said so again
		it.each(['0.0.2', '0.1.0', '1.0.0'])(
			'refuses a Safe of version %s, which never says that it executed',
			async (old) => {
				chainMock.getCode.mockResolvedValue(SAFE_PROXY_CODE);
				chainMock.readContract.mockResolvedValue(
					aggregate3(threshold(1n), owners([OWNER_A]), version(old))
				);
				await expect(isSafeAccount()).rejects.toThrow(SAFE_SILENT_VERSION_MESSAGE);
			}
		);

		it.each([
			['the first that does, 1.1.0', version('1.1.0')],
			['1.3.0', version('1.3.0')],
			['a later one', version('1.10.0')],
			// One that answers as a Safe does and has no version to be judged by
			['none', reverting(version('1.0.0'))],
			['nothing readable', empty]
		])('takes a Safe whose version is %s', async (_which, said) => {
			chainMock.getCode.mockResolvedValue(SAFE_PROXY_CODE);
			chainMock.readContract.mockResolvedValue(aggregate3(threshold(1n), owners([OWNER_A]), said));
			expect(await isSafeAccount()).toBe(true);
		});

		it.each([
			['getThreshold reverts', aggregate3(reverting(threshold(1n)), owners([OWNER_A]))],
			['getOwners reverts', aggregate3(threshold(1n), reverting(owners([OWNER_A])))],
			// A contract whose fallback accepts any call and returns nothing
			['both return nothing', aggregate3(empty, empty)],
			['the threshold is zero', aggregate3(threshold(0n), owners([OWNER_A]))],
			['the threshold exceeds the owners', aggregate3(threshold(2n), owners([OWNER_A]))]
		])('takes a contract for an ordinary wallet when %s', async (_case, answer) => {
			chainMock.getCode.mockResolvedValue(SAFE_PROXY_CODE);
			chainMock.readContract.mockResolvedValue(answer);
			expect(await isSafeAccount()).toBe(false);
		});

		// viem reports an internal RPC error as a revert, so a revert of the
		// call itself must not read as "not a Safe"
		it('throws when the Multicall3 call fails, instead of guessing', async () => {
			chainMock.getCode.mockResolvedValue(SAFE_PROXY_CODE);
			chainMock.readContract.mockRejectedValue(new Error('internal error'));
			await expect(isSafeAccount()).rejects.toThrow(SAFE_CHECK_FAILED_MESSAGE);
		});

		it("throws when the account's code can't be read", async () => {
			chainMock.getCode.mockRejectedValue(new Error('fetch failed'));
			await expect(isSafeAccount()).rejects.toThrow(SAFE_CHECK_FAILED_MESSAGE);
		});

		// Nothing could follow its proposals to the transactions that execute them
		it('refuses a Safe when no Safe Transaction Service is set up', async () => {
			state.url = '';
			chainMock.getCode.mockResolvedValue(SAFE_PROXY_CODE);
			chainMock.readContract.mockResolvedValue(aggregate3(threshold(1n), owners([OWNER_A])));
			await expect(isSafeAccount()).rejects.toThrow(SAFE_UNSUPPORTED_MESSAGE);
		});

		it('still takes an ordinary wallet for one with no Safe Transaction Service', async () => {
			state.url = '';
			chainMock.getCode.mockResolvedValue(undefined);
			expect(await isSafeAccount()).toBe(false);
		});
	});

	describe('waitForSafeTransaction', () => {
		const DAY_MS = 24 * 60 * 60 * 1000;
		const pending = async () => jsonResponse({ transactionHash: null });
		const unknown = async () => jsonResponse({ detail: 'Not found.' }, 404);
		let hidden = false;

		function setHidden(value: boolean) {
			hidden = value;
			document.dispatchEvent(new Event('visibilitychange'));
		}

		async function waitFor(id: string, signal?: AbortSignal) {
			const { waitForSafeTransaction } = await import('#lib/internals/web3/wallet/safe.js');
			return waitForSafeTransaction(id as `0x${string}`, signal);
		}

		beforeEach(() => {
			hidden = false;
			Object.defineProperty(document, 'hidden', { configurable: true, get: () => hidden });
			vi.spyOn(console, 'warn').mockImplementation(() => {});
			// The chain holds no transaction of the hash asked for, unless a test says so
			chainMock.getTransaction.mockReset();
			chainMock.getTransaction.mockRejectedValue(new Error('TransactionNotFoundError'));
		});

		afterEach(() => {
			vi.useRealTimers();
			vi.restoreAllMocks();
			Reflect.deleteProperty(document, 'hidden');
		});

		it('resolves immediately when the transaction is already executed', async () => {
			fetchMock.mockResolvedValueOnce(jsonResponse({ transactionHash: MINED_HASH }));
			expect(await waitFor(SAFE_TX_HASH)).toBe(MINED_HASH);
		});

		it('asks again (after a null, then a transient error) until executed', async () => {
			vi.useFakeTimers();
			fetchMock
				.mockResolvedValueOnce(jsonResponse({ transactionHash: null })) // pending
				.mockRejectedValueOnce(new Error('network blip')) // transient
				.mockResolvedValueOnce(jsonResponse({ transactionHash: MINED_HASH })); // executed

			const promise = waitFor(SAFE_TX_HASH);
			await vi.advanceTimersByTimeAsync(BLOCK_TIME_MS);
			await vi.advanceTimersByTimeAsync(BLOCK_TIME_MS);
			expect(await promise).toBe(MINED_HASH);
			// A proposal the service holds is not looked for on the chain: only
			// the answer that was none was
			expect(chainMock.getTransaction).toHaveBeenCalledTimes(1);
		});

		// One wait a period, for as long as the co-signers take
		it('leaves no listener on the document behind, wait after wait', async () => {
			vi.useFakeTimers();
			const listening = (spy: { mock: { calls: unknown[][] } }) =>
				spy.mock.calls.filter(([type]) => type === 'visibilitychange').length;
			const added = vi.spyOn(document, 'addEventListener');
			const removed = vi.spyOn(document, 'removeEventListener');
			fetchMock
				.mockImplementationOnce(pending)
				.mockImplementationOnce(pending)
				.mockResolvedValueOnce(jsonResponse({ transactionHash: MINED_HASH }));

			const promise = waitFor(SAFE_TX_HASH);
			await vi.advanceTimersByTimeAsync(2 * BLOCK_TIME_MS);

			expect(await promise).toBe(MINED_HASH);
			expect(listening(added)).toBe(2);
			expect(listening(removed)).toBe(2);
		});

		// Its own copy of the request timeout went with the others (utils/timing.ts)
		it('gives up on a request the service doesn’t answer, and asks again', async () => {
			vi.useFakeTimers();
			fetchMock
				.mockImplementationOnce(
					(_url: string, init: RequestInit) =>
						new Promise((_resolve, reject) => {
							init.signal?.addEventListener('abort', () => reject(init.signal?.reason));
						})
				)
				.mockResolvedValueOnce(jsonResponse({ transactionHash: MINED_HASH }));

			const promise = waitFor(SAFE_TX_HASH);
			await vi.advanceTimersByTimeAsync(NETWORK_TIMEOUT_MS + BLOCK_TIME_MS - 1);
			expect(fetchMock).toHaveBeenCalledTimes(1);
			// the timeout, then the poll's first period
			await vi.advanceTimersByTimeAsync(1);

			expect(fetchMock).toHaveBeenCalledTimes(2);
			expect(await promise).toBe(MINED_HASH);
		});

		it('throws when the URL is unset', async () => {
			state.url = '';
			await expect(waitFor(SAFE_TX_HASH)).rejects.toThrow(/not configured/i);
		});

		// Asked without a key, the service allows a client 5,000 requests in 30
		// days. Asked every 2 seconds, one modal left open spent that in three
		// hours, and every proposal after it stayed "Queued" for the rest of the month
		it('asks once a block at first, half as often after every ten asks, and once in ten minutes at the slowest', async () => {
			vi.useFakeTimers();
			fetchMock.mockImplementation(pending);
			const controller = new AbortController();
			void waitFor(SAFE_TX_HASH, controller.signal).catch(() => {});
			await vi.advanceTimersByTimeAsync(0);
			expect(fetchMock).toHaveBeenCalledTimes(1);

			// Nine waits of a block
			for (let ask = 2; ask <= 10; ask++) {
				await vi.advanceTimersByTimeAsync(BLOCK_TIME_MS - 1);
				expect(fetchMock).toHaveBeenCalledTimes(ask - 1);
				await vi.advanceTimersByTimeAsync(1);
				expect(fetchMock).toHaveBeenCalledTimes(ask);
			}
			// then of two
			await vi.advanceTimersByTimeAsync(2 * BLOCK_TIME_MS - 1);
			expect(fetchMock).toHaveBeenCalledTimes(10);
			await vi.advanceTimersByTimeAsync(1);
			expect(fetchMock).toHaveBeenCalledTimes(11);

			// A month on it has stayed inside what the service allows
			await vi.advanceTimersByTimeAsync(30 * DAY_MS);
			const inAMonth = fetchMock.mock.calls.length;
			expect(inAMonth).toBeLessThan(5000);
			// and it still asks, with no timeout: once in ten minutes
			await vi.advanceTimersByTimeAsync(50 * BLOCK_TIME_MS);
			expect(fetchMock).toHaveBeenCalledTimes(inAMonth + 1);
			controller.abort(new Error('done'));
		});

		// The poll kept a timer of its own, which a hidden tab did not stop
		it('asks nothing while the tab is hidden, and at once when it is shown again', async () => {
			vi.useFakeTimers();
			fetchMock.mockImplementation(pending);
			const controller = new AbortController();
			void waitFor(SAFE_TX_HASH, controller.signal).catch(() => {});
			await vi.advanceTimersByTimeAsync(0);
			expect(fetchMock).toHaveBeenCalledTimes(1);

			setHidden(true);
			await vi.advanceTimersByTimeAsync(DAY_MS);
			expect(fetchMock).toHaveBeenCalledTimes(1);

			setHidden(false);
			await vi.advanceTimersByTimeAsync(0);
			expect(fetchMock).toHaveBeenCalledTimes(2);

			// Back from signing in the Safe's own tab before the period is over:
			// asked now, not a period later
			setHidden(true);
			setHidden(false);
			await vi.advanceTimersByTimeAsync(0);
			expect(fetchMock).toHaveBeenCalledTimes(3);
			controller.abort(new Error('done'));
		});

		// A dismissed flow went on polling every 2 seconds until the page closed
		it('stops polling once the signal aborts', async () => {
			vi.useFakeTimers();
			fetchMock.mockImplementation(pending);

			const controller = new AbortController();
			const outcome = waitFor(SAFE_TX_HASH, controller.signal).then(
				() => 'resolved',
				(e: unknown) => e
			);
			await vi.advanceTimersByTimeAsync(BLOCK_TIME_MS);
			expect(fetchMock).toHaveBeenCalledTimes(2);

			const reason = new Error('dismissed');
			controller.abort(reason);
			await vi.advanceTimersByTimeAsync(DAY_MS);
			// and a tab shown again asks nothing for it either
			setHidden(true);
			setHidden(false);
			await vi.advanceTimersByTimeAsync(DAY_MS);

			expect(fetchMock).toHaveBeenCalledTimes(2);
			expect(await outcome).toBe(reason);
		});

		it('cancels the request in flight when the signal aborts', async () => {
			// Like the real fetch: hangs until its own signal aborts
			fetchMock.mockImplementation(
				(_url: string, init: RequestInit) =>
					new Promise((_resolve, reject) => {
						init.signal?.addEventListener('abort', () => reject(init.signal?.reason));
					})
			);

			const controller = new AbortController();
			const outcome = waitFor(SAFE_TX_HASH, controller.signal).then(
				() => 'resolved',
				(e: unknown) => e
			);
			await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
			const reason = new Error('dismissed');
			controller.abort(reason);

			expect(await outcome).toBe(reason);
			expect(fetchMock).toHaveBeenCalledTimes(1);
		});

		// The timeout and the stop ended as the headers arrived. A body that went
		// quiet after them was waited for without limit: the modal said "Queued"
		// for good, and closing it left the form's submit disabled
		describe('where an answer stops after its headers', () => {
			// As the real fetch: the body settles only with the request
			const stalled = async (_url: string, init: RequestInit) =>
				({
					ok: true,
					status: 200,
					json: () =>
						new Promise((_resolve, reject) => {
							init.signal!.addEventListener('abort', () => reject(init.signal!.reason));
						})
				}) as unknown as Response;

			it('gives up on it as on a request never answered, and asks again', async () => {
				vi.useFakeTimers();
				fetchMock
					.mockImplementationOnce(stalled)
					.mockResolvedValueOnce(jsonResponse({ transactionHash: MINED_HASH }));

				let resolved: string | null = null;
				void waitFor(SAFE_TX_HASH).then((hash) => (resolved = hash));
				await vi.advanceTimersByTimeAsync(NETWORK_TIMEOUT_MS + BLOCK_TIME_MS);

				expect(resolved).toBe(MINED_HASH);
				expect(fetchMock).toHaveBeenCalledTimes(2);
			});

			it('ends the wait when the signal aborts', async () => {
				vi.useFakeTimers();
				fetchMock.mockImplementation(stalled);
				const controller = new AbortController();
				let ended: unknown;
				void waitFor(SAFE_TX_HASH, controller.signal).catch((e) => (ended = e));
				await vi.advanceTimersByTimeAsync(0);

				const reason = new Error('dismissed');
				controller.abort(reason);
				await vi.advanceTimersByTimeAsync(0);

				expect(ended).toBe(reason);
			});
		});

		// What it names is waited for as a transaction, which one that can't be
		// a hash never becomes
		it.each([
			['shorter than a hash', '0x1234'],
			['longer than one', `${MINED_HASH}00`],
			['not in hex', `0x${'g'.repeat(64)}`],
			['no text', 7]
		])('asks again where the transaction the service names is %s', async (_what, named) => {
			vi.useFakeTimers();
			fetchMock
				.mockResolvedValueOnce(jsonResponse({ transactionHash: named }))
				.mockResolvedValueOnce(jsonResponse({ transactionHash: MINED_HASH }));

			const promise = waitFor(SAFE_TX_HASH);
			await vi.advanceTimersByTimeAsync(BLOCK_TIME_MS);

			expect(await promise).toBe(MINED_HASH);
		});

		// Safe{Wallet} answers with the hash of the executing transaction when
		// the owner executed at once (its provider: `if (txHash) return txHash`).
		// The service knows no proposal by it, and was asked for one without end
		describe('for an answer that is the executing transaction itself', () => {
			it('hands it back once the chain holds a transaction of that hash', async () => {
				vi.useFakeTimers();
				fetchMock.mockImplementation(unknown);
				// The read node has not heard of it yet, then it has
				chainMock.getTransaction
					.mockRejectedValueOnce(new Error('TransactionNotFoundError'))
					.mockResolvedValue({ hash: MINED_HASH });

				let resolved: string | null = null;
				void waitFor(MINED_HASH).then((hash) => (resolved = hash));
				await vi.advanceTimersByTimeAsync(BLOCK_TIME_MS - 1);
				expect(resolved).toBeNull();
				await vi.advanceTimersByTimeAsync(1);

				expect(resolved).toBe(MINED_HASH);
				expect(chainMock.getTransaction).toHaveBeenLastCalledWith(
					{ id: 'read-config' },
					{ hash: MINED_HASH }
				);
			});

			it('goes on asking for a proposal the service does not know yet', async () => {
				vi.useFakeTimers();
				fetchMock
					.mockImplementationOnce(unknown)
					.mockResolvedValueOnce(jsonResponse({ transactionHash: MINED_HASH }));

				const promise = waitFor(SAFE_TX_HASH);
				await vi.advanceTimersByTimeAsync(BLOCK_TIME_MS);

				expect(await promise).toBe(MINED_HASH);
				expect(fetchMock).toHaveBeenCalledTimes(2);
			});

			it('hands it back where the service refuses, too', async () => {
				fetchMock.mockResolvedValue(jsonResponse({ detail: 'Request was throttled.' }, 429));
				chainMock.getTransaction.mockResolvedValue({ hash: MINED_HASH });

				expect(await waitFor(MINED_HASH)).toBe(MINED_HASH);
			});
		});

		// A refusal was read as "not executed yet": with the quota spent, the
		// modal said "Queued in your Safe" for good
		describe('where the service refuses', () => {
			it.each([401, 403, 429])('fails on a %i, having asked once', async (status) => {
				fetchMock.mockResolvedValue(jsonResponse({ detail: 'Request was throttled.' }, status));

				await expect(waitFor(SAFE_TX_HASH)).rejects.toThrow(SAFE_SERVICE_REFUSED_MESSAGE);
				expect(fetchMock).toHaveBeenCalledTimes(1);
			});

			it('goes on asking after an error of the service itself', async () => {
				vi.useFakeTimers();
				fetchMock
					.mockResolvedValueOnce(jsonResponse({ detail: 'Bad gateway' }, 502))
					.mockResolvedValueOnce(jsonResponse({ transactionHash: MINED_HASH }));

				const promise = waitFor(SAFE_TX_HASH);
				await vi.advanceTimersByTimeAsync(BLOCK_TIME_MS);

				expect(await promise).toBe(MINED_HASH);
			});
		});
	});
});

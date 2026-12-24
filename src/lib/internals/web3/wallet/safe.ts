// Safe (Gnosis Safe) support.
//
// Whether the account is a Safe decides what its wallet's answer to a
// transaction means: a Safe returns the hash of a proposal its owners still
// have to sign (or, where its owner executed at once, of the transaction
// that executed it), any other wallet the hash of a transaction. isSafeAccount
// reads that from the chain. The Safe Transaction Service, off unless
// PUBLIC_SAFE_API_URL is set, resolves a proposal to the transaction that
// executed it. Validation is hand-rolled (Heavy has no valibot dependency);
// we only read the fields we use.

import { getTransaction } from '@wagmi/core';
import { decodeFunctionResult, encodeFunctionData, multicall3Abi, parseAbi, type Hex } from 'viem';
import { isPlainAccount, readContract } from '#lib/web3state/index.js';
import type { Address } from '#lib/types/index.js';
import { isJsonObject } from '#lib/utils/fetchJson.js';
import { BLOCK_TIME_MS, NETWORK_TIMEOUT_MS } from '#lib/utils/timing.js';
import { chain, wagmiConfig } from '../config.js';
import { SAFE_API_URL } from '../env.js';
import {
	SAFE_CHECK_FAILED_MESSAGE,
	SAFE_SERVICE_REFUSED_MESSAGE,
	SAFE_SILENT_VERSION_MESSAGE,
	SAFE_UNSUPPORTED_MESSAGE
} from './safeMessages.js';

const safeAbi = parseAbi([
	'function getThreshold() view returns (uint256)',
	'function getOwners() view returns (address[])',
	'function VERSION() view returns (string)'
]);

/**
 * What `decode` reads of one call's answer, through Multicall3; null where the
 * account did not answer as a Safe does: it reverted, or handed back something
 * else (a fallback that returns nothing, for one)
 */
function answerOf<T>(
	result: { success: boolean; returnData: Hex } | undefined,
	decode: (data: Hex) => T
): T | null {
	if (!result?.success) return null;
	try {
		return decode(result.returnData);
	} catch {
		return null;
	}
}

/**
 * The Safe at `address`, told by its code answering getThreshold and getOwners
 * as a Safe does, with its version where it says one; null for any other
 * account. The calls go through Multicall3, so the EVM decides whether they
 * fail: a node error rejects instead of reading as "not a Safe" (viem
 * reports an internal RPC error as a revert). Its `aggregate3` is read as one
 * call of the web3state layer's, so it is made at the block the other reads
 * are made at, and whichever way the layer sends it the three answers come
 * with the flags Multicall3 set.
 */
async function readSafe(address: Address): Promise<{ version: string | null } | null> {
	if (await isPlainAccount({ address })) return null;

	const multicall3 = chain.contracts?.multicall3?.address;
	if (!multicall3) throw new Error('No Multicall3 address for this chain');
	const results = await readContract({
		address: multicall3,
		abi: multicall3Abi,
		functionName: 'aggregate3',
		args: [
			(['getThreshold', 'getOwners', 'VERSION'] as const).map((functionName) => ({
				target: address,
				allowFailure: true,
				callData: encodeFunctionData({ abi: safeAbi, functionName })
			}))
		]
	});
	const threshold = answerOf(results[0], (data) =>
		decodeFunctionResult({ abi: safeAbi, functionName: 'getThreshold', data })
	);
	const owners = answerOf(results[1], (data) =>
		decodeFunctionResult({ abi: safeAbi, functionName: 'getOwners', data })
	);
	if (!threshold || !owners || BigInt(owners.length) < threshold) return null;
	return {
		version: answerOf(results[2], (data) =>
			decodeFunctionResult({ abi: safeAbi, functionName: 'VERSION', data })
		)
	};
}

// The versions that emit nothing as they execute a transaction, only
// ExecutionFailed where the call inside it failed (0.0.2, 0.1.0 and 1.0.0:
// their singletons' code on mainnet, 2026-12-21). What the app takes for an
// execution (`safeExecution.ts`) came with 1.1.0
const SILENT_VERSION = /^(0|1\.0)\./;

/**
 * Whether transactions from `address` go through a Safe, read from the chain.
 * Throws rather than guess when the chain can't be read: a Safe taken for an
 * ordinary wallet has its proposal hash waited on as a transaction, and Retry
 * proposes the transaction again. Also throws for a Safe whose proposals
 * nothing could follow to their execution: any, when no Safe Transaction
 * Service is set up, and one of a version that never says it executed.
 */
export async function isSafeAccount(address: Address): Promise<boolean> {
	let safe: Awaited<ReturnType<typeof readSafe>>;
	try {
		safe = await readSafe(address);
	} catch (error) {
		throw new Error(SAFE_CHECK_FAILED_MESSAGE, { cause: error });
	}
	if (!safe) return false;
	if (!SAFE_API_URL) throw new Error(SAFE_UNSUPPORTED_MESSAGE);
	if (SILENT_VERSION.test(safe.version ?? '')) throw new Error(SAFE_SILENT_VERSION_MESSAGE);
	return true;
}

// How often the Safe Transaction Service is asked whether a proposal has been
// executed, while the modal waits on it: once a block at first (nothing is
// executed sooner), half as often after every ten asks, and once in ten
// minutes at the slowest, which it reaches two hours in. Asked without a key,
// the service allows a client 5,000 requests in 30 days (its x-ratelimit
// headers, 2026-12-20), which is one in 8.6 minutes: asked every 2 seconds, as
// it was, one modal left open spent that in three hours, and every proposal
// after it stayed "Queued" for the rest of the month
const ASKS_AT_EACH_PERIOD = 10;
const SLOWEST_POLL_MS = 50 * BLOCK_TIME_MS;

function pollDelay(asked: number): number {
	return Math.min(BLOCK_TIME_MS * 2 ** Math.floor(asked / ASKS_AT_EACH_PERIOD), SLOWEST_POLL_MS);
}

// What the service answers a client it will not serve: no key where it wants
// one, or its quota spent. Asking again changes neither
const REFUSALS = [401, 403, 429];

// GET `${SAFE_API_URL}/v1${path}`: the status, and the JSON of an answer that
// was one (null otherwise). The timeout covers all of it, the body as well as
// the headers, and so does `signal`: an answer can stop between the two. The
// configured URL already includes the service's `/api` prefix (.env.example)
async function safeApiCall(
	path: string,
	signal?: AbortSignal
): Promise<{ status: number; data: unknown }> {
	if (!SAFE_API_URL) {
		throw new Error('Safe support is not configured (PUBLIC_SAFE_API_URL unset)');
	}
	const controller = new AbortController();
	const timeout = setTimeout(() => controller.abort(), NETWORK_TIMEOUT_MS);
	const onAbort = () => controller.abort(signal?.reason);
	signal?.addEventListener('abort', onAbort, { once: true });
	try {
		const response = await fetch(`${SAFE_API_URL}/v1${path}`, {
			method: 'GET',
			headers: { Accept: 'application/json' },
			signal: controller.signal
		});
		return { status: response.status, data: response.ok ? await response.json() : null };
	} finally {
		clearTimeout(timeout);
		signal?.removeEventListener('abort', onAbort);
	}
}

// Resolves when the service is to be asked again: `ms` from now while the tab
// is shown, and as soon as it is shown again where it was hidden (the person is
// back from signing in the Safe's own tab). A hidden tab asks nothing, as it
// reads nothing of the chain. Rejects as soon as `signal` aborts
function nextAsk(ms: number, signal?: AbortSignal): Promise<void> {
	return new Promise((resolve, reject) => {
		if (signal?.aborted) return reject(signal.reason);
		const settle = (end: () => void) => {
			clearTimeout(timer);
			document.removeEventListener('visibilitychange', whenShown);
			signal?.removeEventListener('abort', onAbort);
			end();
		};
		const whenShown = () => {
			if (!document.hidden) settle(resolve);
		};
		const onAbort = () => settle(() => reject(signal?.reason));
		const timer = setTimeout(whenShown, ms);
		document.addEventListener('visibilitychange', whenShown);
		signal?.addEventListener('abort', onAbort, { once: true });
	});
}

// Whether the chain holds a transaction of this hash, mined or waiting to be
async function isTransaction(hash: `0x${string}`): Promise<boolean> {
	return getTransaction(wagmiConfig, { hash }).then(
		() => true,
		() => false
	);
}

/**
 * The hash of the transaction that carries out what a Safe's wallet answered
 * with `id`, once there is one. `id` is a proposal's safeTxHash, which the Safe
 * Transaction Service is asked for until it names the transaction that
 * executed it; or, from a Safe whose owner executed at once, the hash of that
 * transaction itself (Safe{Wallet}'s provider: `if (txHash) return txHash`),
 * which the service knows no proposal by and the chain does: it was asked for
 * as a proposal without end, and the step stayed "Queued in your Safe".
 *
 * There is no timeout, since co-signers can take days, and an answer that is
 * none (a network error, a 404, a 5xx) is asked for again. A refusal (401, 403,
 * 429) is not: it throws, where it was read as "not executed yet" for good.
 * Pass `signal` to stop: it rejects with the abort reason.
 */
export async function waitForSafeTransaction(
	id: `0x${string}`,
	signal?: AbortSignal
): Promise<`0x${string}`> {
	if (!SAFE_API_URL) {
		throw new Error('Safe support is not configured (PUBLIC_SAFE_API_URL unset)');
	}

	for (let asked = 1; ; asked++) {
		signal?.throwIfAborted();
		// The status of an answer that was none (0: the request itself failed)
		let failed: number | null = null;
		try {
			const { status, data } = await safeApiCall(`/multisig-transactions/${id}`, signal);
			if (isJsonObject(data)) {
				const { transactionHash: executed } = data;
				if (typeof executed === 'string' && /^0x[0-9a-fA-F]{64}$/.test(executed)) {
					return executed as `0x${string}`;
				}
			} else failed = status;
		} catch (err) {
			signal?.throwIfAborted();
			console.warn('Safe transaction poll failed, retrying:', err);
			failed = 0;
		}
		if (failed !== null) {
			if (await isTransaction(id)) return id;
			if (REFUSALS.includes(failed)) throw new Error(SAFE_SERVICE_REFUSED_MESSAGE);
		}
		await nextAsk(pollDelay(asked), signal);
	}
}

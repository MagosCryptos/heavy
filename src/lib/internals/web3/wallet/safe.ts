// Safe (Gnosis Safe) support.
//
// Whether the account is a Safe decides what its wallet's answer to a
// transaction means: a Safe returns the hash of a proposal its owners still
// have to sign, any other wallet the hash of a transaction. isSafeAccount
// reads that from the chain. The Safe Transaction Service, off unless
// PUBLIC_SAFE_API_URL is set, resolves a proposal to the transaction that
// executed it. Validation is hand-rolled (Heavy has no valibot dependency);
// we only read the fields we use.

import { call, getBytecode } from '@wagmi/core';
import { decodeFunctionResult, encodeFunctionData, multicall3Abi, parseAbi } from 'viem';
import type { Address } from '#lib/types/index.js';
import { NETWORK_TIMEOUT_MS } from '#lib/utils/timing.js';
import { chain, wagmiConfig } from '../config.js';
import { SAFE_API_URL } from '../env.js';
import { SAFE_CHECK_FAILED_MESSAGE, SAFE_UNSUPPORTED_MESSAGE } from './safeMessages.js';

const safeAbi = parseAbi([
	'function getThreshold() view returns (uint256)',
	'function getOwners() view returns (address[])'
]);

// An EOA delegating to a contract under EIP-7702 has code too: 0xef0100 and
// the contract's address. It still signs its own transactions.
const DELEGATION_PREFIX = '0xef0100';
const DELEGATION_LENGTH = 2 + 2 * 23;

function isDelegation(code: string): boolean {
	return code.startsWith(DELEGATION_PREFIX) && code.length === DELEGATION_LENGTH;
}

/**
 * Whether `address` signs with its own key: it has no code, or it is an EOA
 * delegating under EIP-7702. A token's permit checks a signature with
 * ecrecover, which only such an account's signature passes. Throws when the
 * code can't be read.
 */
export async function isPlainAccount(address: Address): Promise<boolean> {
	const code = await getBytecode(wagmiConfig, { address });
	return !code || code === '0x' || isDelegation(code);
}

/**
 * Whether the code at `address` answers getThreshold and getOwners as a Safe
 * does. Both calls go through Multicall3, so the EVM decides whether they
 * fail: a node error rejects instead of reading as "not a Safe" (viem
 * reports an internal RPC error as a revert).
 */
async function readIsSafe(address: Address): Promise<boolean> {
	const code = await getBytecode(wagmiConfig, { address });
	if (!code || code === '0x') return false;
	if (isDelegation(code)) return false;

	const multicall3 = chain.contracts?.multicall3?.address;
	if (!multicall3) throw new Error('No Multicall3 address for this chain');
	const { data } = await call(wagmiConfig, {
		to: multicall3,
		data: encodeFunctionData({
			abi: multicall3Abi,
			functionName: 'aggregate3',
			args: [
				[
					{
						target: address,
						allowFailure: true,
						callData: encodeFunctionData({ abi: safeAbi, functionName: 'getThreshold' })
					},
					{
						target: address,
						allowFailure: true,
						callData: encodeFunctionData({ abi: safeAbi, functionName: 'getOwners' })
					}
				]
			]
		})
	});
	const [threshold, owners] = decodeFunctionResult({
		abi: multicall3Abi,
		functionName: 'aggregate3',
		data: data ?? '0x'
	});
	if (!threshold?.success || !owners?.success) return false;
	try {
		const required = decodeFunctionResult({
			abi: safeAbi,
			functionName: 'getThreshold',
			data: threshold.returnData
		});
		const signers = decodeFunctionResult({
			abi: safeAbi,
			functionName: 'getOwners',
			data: owners.returnData
		});
		return required >= 1n && BigInt(signers.length) >= required;
	} catch {
		// It answered, but not with what a Safe returns (a fallback that
		// returns nothing, for one)
		return false;
	}
}

/**
 * Whether transactions from `address` go through a Safe, read from the chain.
 * Throws rather than guess when the chain can't be read: a Safe taken for an
 * ordinary wallet has its proposal hash waited on as a transaction, and Retry
 * proposes the transaction again. Also throws for a Safe when no Safe
 * Transaction Service is set up, since nothing could follow its proposals.
 */
export async function isSafeAccount(address: Address): Promise<boolean> {
	let safe: boolean;
	try {
		safe = await readIsSafe(address);
	} catch (error) {
		throw new Error(SAFE_CHECK_FAILED_MESSAGE, { cause: error });
	}
	if (safe && !SAFE_API_URL) throw new Error(SAFE_UNSUPPORTED_MESSAGE);
	return safe;
}

// How often the Safe Transaction Service is asked whether a proposal has
// been executed, while the modal waits on it
const POLL_INTERVAL_MS = 2000;

// GET `${SAFE_API_URL}/v1${path}` with a per-request timeout, also cancelled
// by `signal`. The configured URL already includes the service's `/api`
// prefix (see .env.example).
async function safeApiCall(path: string, signal?: AbortSignal): Promise<Response> {
	if (!SAFE_API_URL) {
		throw new Error('Safe support is not configured (PUBLIC_SAFE_API_URL unset)');
	}
	const controller = new AbortController();
	const timeout = setTimeout(() => controller.abort(), NETWORK_TIMEOUT_MS);
	const onAbort = () => controller.abort(signal?.reason);
	signal?.addEventListener('abort', onAbort, { once: true });
	try {
		return await fetch(`${SAFE_API_URL}/v1${path}`, {
			method: 'GET',
			headers: { Accept: 'application/json' },
			signal: controller.signal
		});
	} finally {
		clearTimeout(timeout);
		signal?.removeEventListener('abort', onAbort);
	}
}

// Resolves after `ms`, or rejects as soon as `signal` aborts
function sleep(ms: number, signal?: AbortSignal): Promise<void> {
	return new Promise((resolve, reject) => {
		if (signal?.aborted) return reject(signal.reason);
		const onAbort = () => {
			clearTimeout(timer);
			reject(signal?.reason);
		};
		const timer = setTimeout(() => {
			signal?.removeEventListener('abort', onAbort);
			resolve();
		}, ms);
		signal?.addEventListener('abort', onAbort, { once: true });
	});
}

/**
 * Poll the Safe Transaction Service until the multisig transaction identified by
 * `safeTxHash` has been executed on-chain, resolving to its mined transaction
 * hash. Transient network/parse errors are swallowed and the poll continues.
 *
 * There is no timeout, since co-signers can take days. Pass `signal` to stop
 * polling: it rejects with the abort reason. Without it, a dismissed flow
 * went on polling every 2 seconds until the page was closed.
 */
export async function waitForSafeTransaction(
	safeTxHash: `0x${string}`,
	signal?: AbortSignal
): Promise<`0x${string}`> {
	if (!SAFE_API_URL) {
		throw new Error('Safe support is not configured (PUBLIC_SAFE_API_URL unset)');
	}

	for (;;) {
		signal?.throwIfAborted();
		try {
			const res = await safeApiCall(`/multisig-transactions/${safeTxHash}`, signal);
			if (res.ok) {
				const data = (await res.json()) as { transactionHash?: unknown };
				if (
					typeof data.transactionHash === 'string' &&
					/^0x[0-9a-fA-F]{64}$/.test(data.transactionHash)
				) {
					return data.transactionHash as `0x${string}`;
				}
			}
		} catch (err) {
			signal?.throwIfAborted();
			// Swallow transient errors and keep polling until executed.
			console.warn('Safe transaction poll failed, retrying:', err);
		}
		await sleep(POLL_INTERVAL_MS, signal);
	}
}

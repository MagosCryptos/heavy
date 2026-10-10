// Safe (Gnosis Safe) Transaction Service client
//
// Off-chain REST calls used to (1) detect whether a connected account is a Safe
// and (2) resolve a proposed safeTxHash to its mined transaction hash. Both are
// no-ops / throw clearly when PUBLIC_SAFE_API_URL is unset, so EOA behavior is
// unchanged when Safe support is disabled. Validation is hand-rolled (Heavy has
// no valibot dependency); we only read the fields we use.

import type { Address } from '#lib/types/index.js';
import { SAFE_API_URL } from './env';

export interface SafeStatus {
	address: Address;
	threshold: number;
	owners: Address[];
}

const FETCH_TIMEOUT_MS = 10000;
const POLL_INTERVAL_MS = 2000;

// GET `${SAFE_API_URL}/v1${path}` with a per-request timeout, also cancelled
// by `signal`. The configured URL already includes the service's `/api`
// prefix (see .env.example).
async function safeApiCall(path: string, signal?: AbortSignal): Promise<Response> {
	if (!SAFE_API_URL) {
		throw new Error('Safe support is not configured (PUBLIC_SAFE_API_URL unset)');
	}
	const controller = new AbortController();
	const timeout = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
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
 * Return Safe metadata if `address` is a Safe on the configured service, or null
 * if it is a regular EOA (404) or Safe support is disabled. Throws on other
 * non-2xx responses or a malformed body.
 */
export async function getSafeStatus(address: Address): Promise<SafeStatus | null> {
	if (!SAFE_API_URL) return null;

	const res = await safeApiCall(`/safes/${address}`);
	if (res.status === 404) return null; // not a Safe — a regular EOA
	if (!res.ok) throw new Error(`Safe status request failed: ${res.status}`);

	const data = (await res.json()) as {
		address?: unknown;
		threshold?: unknown;
		owners?: unknown;
	};
	if (
		typeof data.address !== 'string' ||
		typeof data.threshold !== 'number' ||
		!Array.isArray(data.owners)
	) {
		throw new Error('Malformed Safe status response');
	}
	return {
		address: data.address as Address,
		threshold: data.threshold,
		owners: data.owners as Address[]
	};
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

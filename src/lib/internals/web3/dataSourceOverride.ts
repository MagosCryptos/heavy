// A user's own RPC and subgraph, set in the Data sources modal and kept in
// localStorage (upstream's data-sources-override.ts). They apply at load:
// web3/env.ts reads the RPC into CHAIN_CONFIG, so the read config, its
// WalletConnect fallback and AppKit all use it, and graphql/client.ts reads
// the subgraph. Saving reloads the page.
//
// Upstream saves any http(s) URL. Here an RPC must be https, on the hosts the
// page's CSP allows (config/rpcAllowList.ts), and answer eth_chainId with
// this chain's id; a subgraph must be the configured subgraph (its id) on the
// configured origin, with the user's own key, and answer like the BOLD
// subgraph. A build with PUBLIC_DATA_SOURCES_ANY_HOST takes any https host for
// both. A stored value is checked again at load, so one a later build no
// longer allows is ignored, and none applies on a shared IPFS gateway path,
// where another site can write this origin's storage. A stored RPC is also
// checked against the chain at boot (dataSources state object).

import { PUBLIC_DATA_SOURCES_ANY_HOST, PUBLIC_SUBGRAPH_URL } from '$app/env/public';
import { isAllowedRpcHost } from '../../../config/rpcAllowList.js';
import { NETWORK_TIMEOUT_MS } from '#lib/utils/timing.js';
import { onSharedGatewayPath } from '#lib/utils/gatewayPath.js';

const RPC_KEY = 'heavy:rpc-override';
const SUBGRAPH_KEY = 'heavy:subgraph-override';

export const ANY_HOST = PUBLIC_DATA_SOURCES_ANY_HOST === 'true';

type UrlCheck = { ok: true; url: string } | { ok: false; error: string };

function parseHttps(text: string): URL | null {
	try {
		const url = new URL(text.trim());
		return url.protocol === 'https:' ? url : null;
	} catch {
		return null;
	}
}

/** The origin of the subgraph the build is configured with, or null */
export function configuredSubgraphOrigin(): string | null {
	try {
		return PUBLIC_SUBGRAPH_URL ? new URL(PUBLIC_SUBGRAPH_URL).origin : null;
	} catch {
		return null;
	}
}

// The Graph's gateway serves anyone's published subgraph on one origin:
// /api/<key>/subgraphs/id/<id> (or /deployments/id/<Qm…>, or no key when it is
// sent in a header). What names the subgraph is the part after the key, so a
// user may change the key but not the id. Any other URL shape (a Studio query
// URL) has no key to change, and its whole path names it.
const GATEWAY_PATH = /^\/api\/(?:[^/]+\/)?((?:subgraphs|deployments)\/id\/[^/]+)\/?$/;

/** What names the subgraph at `url`: its id on the gateway, else its path */
function subgraphIdentity(url: URL): string {
	return GATEWAY_PATH.exec(url.pathname)?.[1] ?? url.pathname;
}

/** The identity of the subgraph the build is configured with, or null */
function configuredSubgraphIdentity(): string | null {
	try {
		return PUBLIC_SUBGRAPH_URL ? subgraphIdentity(new URL(PUBLIC_SUBGRAPH_URL)) : null;
	} catch {
		return null;
	}
}

/** Whether `text` is an RPC URL the page may use, before asking it anything */
export function checkRpcUrl(text: string): UrlCheck {
	const url = parseHttps(text);
	if (!url) return { ok: false, error: 'Enter an https:// URL.' };
	// fetch refuses a URL with credentials in it
	if (url.username || url.password) {
		return { ok: false, error: 'Leave the user name and password out of the URL.' };
	}
	if (!ANY_HOST) {
		// The CSP allows these hosts on the default port only
		if (url.port !== '') return { ok: false, error: 'Use the provider’s URL without a port.' };
		if (!isAllowedRpcHost(url.hostname)) {
			return {
				ok: false,
				error: 'This app can’t reach that host. Use one of the providers below.'
			};
		}
	}
	return { ok: true, url: url.href };
}

/** Whether `text` is a subgraph URL the page may use, before asking it anything */
export function checkSubgraphUrl(text: string): UrlCheck {
	const url = parseHttps(text);
	if (!url) return { ok: false, error: 'Enter an https:// URL.' };
	if (url.username || url.password) {
		return { ok: false, error: 'Leave the user name and password out of the URL.' };
	}
	const origin = configuredSubgraphOrigin();
	if (!ANY_HOST && url.origin !== origin) {
		return {
			ok: false,
			error: origin
				? `The subgraph has to be on ${origin}, like the app’s own.`
				: 'This build doesn’t take a custom subgraph.'
		};
	}
	// The gateway serves every published subgraph, so the origin alone would
	// let a copy that lists other troves, delegates and rates stand in
	if (!ANY_HOST && subgraphIdentity(url) !== configuredSubgraphIdentity()) {
		return {
			ok: false,
			error: 'That is a different subgraph. Use the app’s own subgraph, with your key.'
		};
	}
	return { ok: true, url: url.href };
}

async function postJson(url: string, body: unknown): Promise<unknown> {
	const response = await fetch(url, {
		method: 'POST',
		headers: { 'content-type': 'application/json' },
		body: JSON.stringify(body),
		signal: AbortSignal.timeout(NETWORK_TIMEOUT_MS)
	});
	if (!response.ok) throw new Error(`HTTP ${response.status}`);
	return response.json();
}

function rpcResult(answer: unknown): unknown {
	return (answer as { result?: unknown } | null)?.result;
}

/**
 * Whether the RPC at `url` serves the reads the app makes: the latest block,
 * and a contract call. The identity precompile (0x…04) returns its input on
 * every chain, so the call needs no contract address.
 */
async function servesReads(url: string): Promise<boolean> {
	const echo = '0x1234';
	try {
		const head = rpcResult(
			await postJson(url, { jsonrpc: '2.0', id: 1, method: 'eth_blockNumber', params: [] })
		);
		if (typeof head !== 'string' || !/^0x[0-9a-f]+$/i.test(head)) return false;
		const called = rpcResult(
			await postJson(url, {
				jsonrpc: '2.0',
				id: 1,
				method: 'eth_call',
				params: [{ to: '0x0000000000000000000000000000000000000004', data: echo }, 'latest']
			})
		);
		return called === echo;
	} catch {
		return false;
	}
}

/** Why the RPC at `url` won't do, or null when it serves `chainId` and the app's reads */
export async function verifyRpc(url: string, chainId: number): Promise<string | null> {
	let answer: unknown;
	try {
		answer = await postJson(url, { jsonrpc: '2.0', id: 1, method: 'eth_chainId', params: [] });
	} catch {
		return 'That RPC didn’t answer. Check the URL and its key.';
	}
	const result = rpcResult(answer);
	if (typeof result !== 'string' || !/^0x[0-9a-f]+$/i.test(result)) {
		return 'That URL doesn’t answer like an Ethereum RPC.';
	}
	const served = Number(BigInt(result));
	if (served !== chainId) return `That RPC serves chain ${served}, not chain ${chainId}.`;
	// A provider can serve the chain id and still refuse what the app reads:
	// Flashbots' RPC refuses eth_call, and Cloudflare's gateway errors on the
	// block number and on calls
	return (await servesReads(url))
		? null
		: 'That RPC answers, but not the reads this app makes (eth_blockNumber and eth_call). Use another provider.';
}

/** How far behind the build's RPC a stored one's latest block may be at boot (a frozen or lagging RPC shows old figures as current) */
export const MAX_STORED_RPC_LAG_S = 30 * 60;

/** The time of the latest block the RPC at `url` has, in seconds; null when it says none */
async function latestBlockTime(url: string): Promise<number | null> {
	const head = rpcResult(
		await postJson(url, {
			jsonrpc: '2.0',
			id: 1,
			method: 'eth_getBlockByNumber',
			params: ['latest', false]
		})
	) as { timestamp?: unknown } | null | undefined;
	const stamp = head?.timestamp;
	return typeof stamp === 'string' && /^0x[0-9a-f]+$/i.test(stamp) ? Number(BigInt(stamp)) : null;
}

/**
 * Why a stored RPC should not be used, or null. Only definite evidence
 * counts: a chain id that isn't `chainId`, or a latest block more than
 * MAX_STORED_RPC_LAG_S behind the one of the build's own RPC, at `buildUrl`
 * (the device's clock, which can be wrong, is no evidence about the chain). An
 * RPC that doesn't answer is left to the RPC-down banner, since a flaky
 * connection mustn't erase the setting, and one is kept that the build's can't
 * be compared with. (A saved RPC was checked when it was saved; this is for one
 * that changed since, or was written by another site on a shared origin.)
 */
export async function checkStoredRpc(
	url: string,
	chainId: number,
	buildUrl: string
): Promise<string | null> {
	try {
		const id = rpcResult(
			await postJson(url, { jsonrpc: '2.0', id: 1, method: 'eth_chainId', params: [] })
		);
		if (typeof id === 'string' && /^0x[0-9a-f]+$/i.test(id) && Number(BigInt(id)) !== chainId) {
			return `It serves chain ${Number(BigInt(id))}, not chain ${chainId}.`;
		}
		const [stored, build] = await Promise.all([latestBlockTime(url), latestBlockTime(buildUrl)]);
		if (stored === null || build === null) return null;
		const lagS = build - stored;
		return lagS > MAX_STORED_RPC_LAG_S
			? `Its latest block is ${Math.round(lagS / 60)} minutes behind the chain.`
			: null;
	} catch {
		return null;
	}
}

/** Why the subgraph at `url` won't do, or null when it answers like BOLD's */
export async function verifySubgraph(url: string): Promise<string | null> {
	let answer: unknown;
	try {
		answer = await postJson(url, { query: '{ collaterals(first: 1) { id } }' });
	} catch {
		return 'That subgraph didn’t answer. Check the URL and its key.';
	}
	const collaterals = (answer as { data?: { collaterals?: unknown } } | null)?.data?.collaterals;
	return Array.isArray(collaterals) ? null : 'That URL doesn’t answer like the BOLD subgraph.';
}

function read(key: string): string | null {
	try {
		return typeof localStorage === 'undefined' ? null : localStorage.getItem(key);
	} catch {
		return null;
	}
}

function write(key: string, value: string | null) {
	try {
		if (value === null) localStorage.removeItem(key);
		else localStorage.setItem(key, value);
	} catch {
		// Storage blocked: the override can't be kept
	}
}

/**
 * The stored RPC override, if it is still one this build allows. None applies
 * on a shared gateway path: another site on that origin can write the key.
 */
export function readRpcOverride(): string | null {
	if (onSharedGatewayPath()) return null;
	const stored = read(RPC_KEY);
	return stored !== null && checkRpcUrl(stored).ok ? stored : null;
}

/** The stored subgraph override, if it is still one this build allows (and not on a shared gateway path) */
export function readSubgraphOverride(): string | null {
	if (onSharedGatewayPath()) return null;
	const stored = read(SUBGRAPH_KEY);
	return stored !== null && checkSubgraphUrl(stored).ok ? stored : null;
}

const DROPPED_KEY = 'heavy:rpc-override-dropped';

/**
 * Remove the stored RPC after `checkStoredRpc` found a problem, and leave the
 * reason for the next load to show. False when the key could not be removed,
 * where reloading would only repeat the check.
 */
export function dropRpcOverride(reason: string): boolean {
	write(RPC_KEY, null);
	try {
		sessionStorage.setItem(DROPPED_KEY, reason);
	} catch {
		// No notice then; the app's RPC is back in use all the same
	}
	return read(RPC_KEY) === null;
}

/**
 * Why the last load removed the stored RPC, once; null if it didn't. None on a
 * shared gateway path, where no override applies and another site on that
 * origin can write the key: the banner would say its words as the app's.
 */
export function takeDroppedRpcReason(): string | null {
	if (onSharedGatewayPath()) return null;
	try {
		const reason = sessionStorage.getItem(DROPPED_KEY);
		sessionStorage.removeItem(DROPPED_KEY);
		return reason;
	} catch {
		return null;
	}
}

/** Store the overrides (null clears one); they apply from the next load */
export function writeDataSources(sources: { rpc: string | null; subgraph: string | null }) {
	write(RPC_KEY, sources.rpc);
	write(SUBGRAPH_KEY, sources.subgraph);
}

/** Reload so the overrides take effect; a function so tests can replace it */
export function reloadPage() {
	window.location.reload();
}

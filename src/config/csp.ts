// The Content Security Policy SvelteKit writes into every prerendered page as
// a <meta> tag. A meta CSP works on any static host and on IPFS, where no
// headers can be set. Kit's hash mode adds the hash of its own inline
// bootstrap script. frame-ancestors can't be set from a meta tag; framing is
// handled by static/_headers and the frame check in src/routes/+layout.svelte
// (utils/frame.ts).
//
// Build-time only: vite.config.ts calls this with the build's .env. The
// connect-src and img-src hosts come from that .env, so a deployment that
// points PUBLIC_LIQUITY_STATS_URL, PUBLIC_SAFE_API_URL or
// PUBLIC_AIRDROP_VAULTS_URL at another host in _app/env.js after the build
// needs a rebuild (see the README).

// Unprefixed Node imports: the only Node types installed are v12, through
// Vite, which predate the node: prefix.
import { createHash } from 'crypto';
import { existsSync } from 'fs';
import { resolve } from 'path';
import { pathToFileURL } from 'url';
import type { Config } from '@sveltejs/kit/vite';
import { rpcOverrideSources } from './rpcAllowList.ts';

type CspDirectives = NonNullable<NonNullable<Config['csp']>['directives']>;

/** The env vars whose URL the app fetches from at runtime */
const FETCHED_URL_VARS = [
	'PUBLIC_CHAIN_RPC_URL',
	'PUBLIC_CHAIN_WS_URL',
	'PUBLIC_SUBGRAPH_URL',
	'PUBLIC_KNOWN_DELEGATES_URL',
	'PUBLIC_KNOWN_INITIATIVES_URL',
	'PUBLIC_LIQUITY_GOVERNANCE_URL',
	'PUBLIC_LIQUITY_STATS_URL',
	'PUBLIC_SAFE_API_URL',
	'PUBLIC_AIRDROP_VAULTS_URL'
] as const;

/**
 * Allowed even when unset in the build's .env: the RPC fallback in
 * web3/env.ts, the Liquity API, and the Safe Transaction Service, so Safe
 * support can be turned on in _app/env.js without a rebuild. The service moved
 * in 2026: the mainnet address it had redirects to the new one, and a request
 * that is redirected needs both.
 */
const DEFAULT_FETCH_ORIGINS = [
	'https://ethereum-rpc.publicnode.com',
	'https://api.liquity.org',
	'https://api.safe.global',
	'https://safe-transaction-mainnet.safe.global'
];

/**
 * The airdrop vaults' icons load from the origin of their list, which by
 * default is the Liquity API (see earn/airdropVaults.ts); allowed even when
 * unset, so the list can be turned on in _app/env.js without a rebuild.
 */
const DEFAULT_IMAGE_ORIGINS = ['https://api.liquity.org'];

/**
 * WalletConnect/Reown, after Reown's published CSP, less the hosts for
 * features turned off in appkit.ts (swaps, on-ramp, send, activity, email,
 * socials, analytics).
 * pulse is WalletConnect's telemetry, left on by choice.
 */
const WALLETCONNECT_CONNECT = [
	'https://rpc.walletconnect.org',
	'https://rpc.walletconnect.com',
	'wss://relay.walletconnect.org',
	'wss://relay.walletconnect.com',
	'https://relay.walletconnect.org',
	'https://relay.walletconnect.com',
	'https://pulse.walletconnect.org',
	'https://pulse.walletconnect.com',
	'https://api.web3modal.org',
	'https://api.web3modal.com',
	'https://verify.walletconnect.org',
	'https://verify.walletconnect.com'
];

const WALLETCONNECT_FRAMES = [
	'https://verify.walletconnect.org',
	'https://verify.walletconnect.com',
	'https://secure.walletconnect.org',
	'https://secure.walletconnect.com'
];

/** The Coinbase and Base Account connectors: WalletLink, and their telemetry */
const COINBASE_CONNECT = ['wss://www.walletlink.org', 'https://cca-lite.coinbase.com'];

/** The origin of a URL setting, or null when it is unset or not a URL */
export function urlOrigin(value: string | undefined): string | null {
	if (!value) return null;
	try {
		const url = new URL(value);
		return ['https:', 'http:', 'wss:', 'ws:'].includes(url.protocol) ? url.origin : null;
	} catch {
		return null;
	}
}

/**
 * The Coinbase Wallet and Base Account SDKs run their telemetry as an inline
 * <script> they create at startup. Allowing its hash keeps that telemetry
 * working without 'unsafe-inline'. Hashed from the installed packages, which
 * are what the bundle contains, so an SDK update can't silently break it.
 */
export async function telemetryScriptHashes(root = process.cwd()): Promise<string[]> {
	const files = [
		'node_modules/@coinbase/wallet-sdk/dist/core/telemetry/telemetry-content.js',
		'node_modules/@base-org/account/dist/core/telemetry/telemetry-content.js'
	].map((file) => resolve(root, file));

	const hashes = new Set<string>();
	for (const file of files.filter((f) => existsSync(f))) {
		const { TELEMETRY_SCRIPT_CONTENT } = (await import(pathToFileURL(file).href)) as {
			TELEMETRY_SCRIPT_CONTENT?: unknown;
		};
		if (typeof TELEMETRY_SCRIPT_CONTENT !== 'string') continue;
		hashes.add(`sha256-${createHash('sha256').update(TELEMETRY_SCRIPT_CONTENT).digest('base64')}`);
	}
	return [...hashes];
}

type Source = NonNullable<CspDirectives['connect-src']>[number];
type ScriptSource = NonNullable<CspDirectives['script-src']>[number];

export function cspDirectives(
	env: Record<string, string | undefined>,
	scriptHashes: string[] = []
): CspDirectives {
	const fetchOrigins = FETCHED_URL_VARS.map((name) => urlOrigin(env[name])).filter(
		(origin): origin is string => origin !== null
	);
	const images = [
		...new Set(
			[urlOrigin(env.PUBLIC_AIRDROP_VAULTS_URL), ...DEFAULT_IMAGE_ORIGINS].filter(
				(origin): origin is string => origin !== null
			)
		)
	];
	const connect = [
		...new Set([
			...fetchOrigins,
			...DEFAULT_FETCH_ORIGINS,
			// The RPCs a user may switch to in the Data sources modal, or any
			// https host when the build allows any
			...rpcOverrideSources(),
			...(env.PUBLIC_DATA_SOURCES_ANY_HOST === 'true' ? ['https:'] : []),
			...WALLETCONNECT_CONNECT,
			...COINBASE_CONNECT
		])
	];

	return {
		'default-src': ['self'],
		'script-src': ['self', ...(scriptHashes as ScriptSource[])],
		// Kit's page shell has an inline style attribute, Svelte sets style
		// attributes, and AppKit injects <style> elements; with 'self' alone
		// the wallet modal doesn't work. Scripts stay strict.
		'style-src': ['self', 'unsafe-inline'],
		// Wallet icons arrive as data: URIs (EIP-6963) or blob: URLs (AppKit)
		'img-src': ['self', 'data:', 'blob:', ...(images as Source[])],
		'font-src': ['self', 'https://fonts.reown.com'],
		'connect-src': ['self', ...(connect as Source[])],
		'frame-src': WALLETCONNECT_FRAMES as Source[],
		'object-src': ['none'],
		'base-uri': ['self'],
		'form-action': ['self']
	};
}

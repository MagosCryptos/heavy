import { describe, it, expect } from 'vitest';
import { createHash } from 'crypto';
import { readFileSync } from 'fs';
import { cspDirectives, telemetryScriptHashes, urlOrigin } from '../../../src/config/csp.ts';
import { RPC_OVERRIDE_HOSTS } from '../../../src/config/rpcAllowList.ts';
import { checkRpcUrl } from '#lib/internals/web3/dataSourceOverride.js';

const ENV = {
	PUBLIC_CHAIN_RPC_URL: 'https://rpc.example.org/eth',
	PUBLIC_CHAIN_WS_URL: 'wss://ws.example.org/eth/KEY',
	PUBLIC_SUBGRAPH_URL: 'https://gateway.thegraph.com/api/SECRETKEY/subgraphs/id/abc',
	PUBLIC_LIQUITY_STATS_URL: 'https://stats.example.net/v2/ethereum.json',
	PUBLIC_SAFE_API_URL: '',
	PUBLIC_CONTRACT_BOLD_TOKEN: '0x6440f144b7e50d6a8439336510312d2f54beb01d'
};

describe('urlOrigin', () => {
	it('keeps only the origin', () => {
		expect(urlOrigin('https://api.liquity.org/v2/governance')).toBe('https://api.liquity.org');
		expect(urlOrigin('wss://node.example:8546/ws')).toBe('wss://node.example:8546');
	});

	it.each([undefined, '', 'not a url', 'javascript:alert(1)', 'data:text/plain,x'])(
		'is null for %j',
		(value) => {
			expect(urlOrigin(value)).toBeNull();
		}
	);
});

describe('cspDirectives', () => {
	const csp = cspDirectives(ENV, ['sha256-abc=']);

	it('allows fetches to the origins of the configured URLs, and nothing of their paths', () => {
		const connect = csp['connect-src']!;
		expect(connect).toContain('https://rpc.example.org');
		expect(connect).toContain('https://gateway.thegraph.com');
		expect(connect).toContain('https://stats.example.net');
		// The subgraph key is in the URL path; it must not end up in every page
		expect(JSON.stringify(csp)).not.toContain('SECRETKEY');
	});

	it('lets the page open the RPC’s WebSocket, by its origin only', () => {
		const connect = csp['connect-src']!;
		expect(connect).toContain('wss://ws.example.org');
		expect(connect.filter((source) => source.includes('/eth/KEY'))).toEqual([]);
	});

	it('allows the default Liquity API and RPC fallback even when unset', () => {
		const connect = cspDirectives({})['connect-src']!;
		expect(connect).toEqual(
			expect.arrayContaining(['https://api.liquity.org', 'https://ethereum-rpc.publicnode.com'])
		);
	});

	// The example's old address answered every request with a redirect to a host
	// the policy blocked: a Safe's step stayed "Queued" for good
	it('allows the Safe service the example names, and the address that redirects to it', () => {
		const [, url] = readFileSync('.env.example', 'utf8').match(/PUBLIC_SAFE_API_URL=(\S+)/)!;
		const connect = cspDirectives({})['connect-src']!;
		expect(connect).toContain(new URL(url!).origin);
		expect(connect).toContain('https://safe-transaction-mainnet.safe.global');
	});

	it('allows WalletConnect, WalletLink and both telemetry endpoints', () => {
		expect(csp['connect-src']).toEqual(
			expect.arrayContaining([
				'wss://relay.walletconnect.org',
				'https://api.web3modal.org',
				'https://pulse.walletconnect.org',
				'wss://www.walletlink.org',
				'https://cca-lite.coinbase.com'
			])
		);
		expect(csp['frame-src']).toContain('https://verify.walletconnect.org');
	});

	it('runs scripts only from the app itself and the given hashes', () => {
		expect(csp['script-src']).toEqual(['self', 'sha256-abc=']);
		expect(csp['default-src']).toEqual(['self']);
		expect(csp['object-src']).toEqual(['none']);
		expect(csp['base-uri']).toEqual(['self']);
	});

	// The airdrop vault icons load from their list's origin
	it('lets images load from the airdrop vault list origin, and fetches the list', () => {
		const csp = cspDirectives({
			PUBLIC_AIRDROP_VAULTS_URL: 'https://vaults.example.com/v2/airdrop-vaults/ethereum.json'
		});
		expect(csp['img-src']).toEqual([
			'self',
			'data:',
			'blob:',
			'https://vaults.example.com',
			'https://api.liquity.org'
		]);
		expect(csp['connect-src']).toContain('https://vaults.example.com');
	});

	it('lets images load from the Liquity API even when the list is unset, and nowhere else', () => {
		expect(cspDirectives({})['img-src']).toEqual([
			'self',
			'data:',
			'blob:',
			'https://api.liquity.org'
		]);
		expect(
			cspDirectives({ PUBLIC_AIRDROP_VAULTS_URL: 'https://api.liquity.org/v2/x.json' })['img-src']
		).toEqual(['self', 'data:', 'blob:', 'https://api.liquity.org']);
	});

	it('lists each origin once', () => {
		const connect = cspDirectives({
			PUBLIC_KNOWN_DELEGATES_URL: 'https://api.liquity.org/v2/known-delegates/ethereum.json',
			PUBLIC_LIQUITY_GOVERNANCE_URL: 'https://api.liquity.org/v2/governance'
		})['connect-src']!;
		expect(connect.filter((s: string) => s === 'https://api.liquity.org')).toHaveLength(1);
	});
});

// Whether a connect-src source lets the page fetch `url`: the parts of CSP's
// source matching that apply to these sources. A host-source without a port
// matches the scheme's default port only; '*.' matches subdomains only.
function matchesSource(url: URL, source: string): boolean {
	if (/^[a-z][a-z0-9+.-]*:$/.test(source)) return url.protocol === source;
	const match = /^(https|wss|http|ws):\/\/(\*\.)?([^/:]+)(?::(\d+))?$/.exec(source);
	if (!match) return false;
	const [, scheme, wildcard, host, port] = match;
	if (url.protocol !== `${scheme}:`) return false;
	if (wildcard ? !url.hostname.endsWith(`.${host}`) : url.hostname !== host) return false;
	const defaultPort = scheme === 'https' || scheme === 'wss' ? '443' : '80';
	return (port ?? defaultPort) === (url.port || defaultPort);
}

const allowedBy = (connect: string[], url: string) =>
	connect.some((source) => matchesSource(new URL(url), source));

describe('the RPC override check and the CSP', () => {
	// One URL per allow-list entry, plus near misses on each side
	const candidates = [
		...RPC_OVERRIDE_HOSTS.map((host) => `https://${host.replace('*', 'node-1')}/v2/KEY`),
		'https://eth.drpc.org:443/',
		'https://eth.drpc.org:8545/',
		'http://eth.drpc.org/',
		'https://g.alchemy.com/v2/KEY',
		'https://a.b.g.alchemy.com/',
		'https://eth-mainnet.g.alchemy.com.attacker.example/',
		'https://rpc.attacker.example/',
		'https://user:pw@eth.drpc.org/'
	];

	// A saved RPC the CSP blocks would fail every read until it's cleared
	it('lets the page fetch every RPC the check accepts', () => {
		const connect = cspDirectives({})['connect-src']! as string[];
		const accepted = candidates.filter((url) => checkRpcUrl(url).ok);

		expect(accepted.length).toBeGreaterThan(RPC_OVERRIDE_HOSTS.length);
		for (const url of accepted) expect(allowedBy(connect, url), url).toBe(true);
		expect(allowedBy(connect, 'https://rpc.attacker.example/')).toBe(false);
	});

	it('allows any https host only in a build that asks for it', () => {
		expect(cspDirectives({})['connect-src']).not.toContain('https:');
		const connect = cspDirectives({ PUBLIC_DATA_SOURCES_ANY_HOST: 'true' })['connect-src']!;
		expect(connect).toContain('https:');
		expect(allowedBy(connect as string[], 'https://node.example.org:8545/rpc')).toBe(true);
	});
});

describe('telemetryScriptHashes', () => {
	it('hashes the Coinbase telemetry script the SDKs inline at startup', async () => {
		const hashes = await telemetryScriptHashes();
		// Both SDKs ship the same script today
		expect(hashes.length).toBeGreaterThanOrEqual(1);

		const loader = readFileSync(
			'node_modules/@base-org/account/dist/core/telemetry/initCCA.js',
			'utf8'
		);
		// The loader puts this exact text into an inline <script>
		expect(loader.includes('script.textContent = TELEMETRY_SCRIPT_CONTENT')).toBe(true);
		const { TELEMETRY_SCRIPT_CONTENT } =
			await import('../../../node_modules/@base-org/account/dist/core/telemetry/telemetry-content.js');
		const expected = `sha256-${createHash('sha256').update(TELEMETRY_SCRIPT_CONTENT).digest('base64')}`;
		expect(hashes).toContain(expected);
	});

	it('is empty when neither SDK is installed', async () => {
		expect(await telemetryScriptHashes('/nonexistent')).toEqual([]);
	});
});

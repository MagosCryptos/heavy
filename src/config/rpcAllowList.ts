// The RPC hosts a user may point the app at from the Data sources modal.
// Shared by the CSP (csp.ts, at build time) and the check before an override
// is saved (web3/dataSourceOverride.ts), so a URL the check accepts is one
// the page's CSP lets it fetch. A '*.' entry matches any subdomain, as a CSP
// host-source does, but not the domain itself. Imports nothing: csp.ts runs
// in Node.

export const RPC_OVERRIDE_HOSTS = [
	'*.publicnode.com',
	'eth.drpc.org',
	'rpc.flashbots.net',
	'cloudflare-eth.com',
	'mainnet.gateway.tenderly.co',
	'*.g.alchemy.com',
	'*.infura.io',
	'*.quiknode.pro'
] as const;

/** The providers behind RPC_OVERRIDE_HOSTS, for the modal */
export const RPC_OVERRIDE_PROVIDERS =
	'Alchemy, Infura, QuickNode, PublicNode, dRPC, Flashbots, Cloudflare or Tenderly';

/** The CSP sources for RPC_OVERRIDE_HOSTS: https on the default port */
export function rpcOverrideSources(): `https://${string}`[] {
	return RPC_OVERRIDE_HOSTS.map((host) => `https://${host}` as const);
}

/** Whether a hostname is one of RPC_OVERRIDE_HOSTS */
export function isAllowedRpcHost(hostname: string): boolean {
	const host = hostname.toLowerCase();
	return RPC_OVERRIDE_HOSTS.some((entry) =>
		entry.startsWith('*.')
			? host.endsWith(entry.slice(1)) && host.length > entry.length - 1
			: host === entry
	);
}

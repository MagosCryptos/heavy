// Whether the app is served from a path gateway (gateway.example/ipfs/<cid>/
// or /ipns/<name>/). Every site such a gateway serves shares one origin, so
// one localStorage and one set of wallet grants: another site there can write
// what this app state objects. Subdomain gateways and DNSLink give each site its own
// origin.

export function onSharedGatewayPath(
	win: Pick<Window, 'location'> | undefined = typeof window === 'undefined' ? undefined : window
): boolean {
	return !!win && /^\/ip[fn]s\//.test(win.location.pathname);
}

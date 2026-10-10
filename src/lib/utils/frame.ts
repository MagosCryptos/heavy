// Whether the app is running inside another page's frame, where it could be
// overlaid for clickjacking. Hosts that read static/_headers refuse framing
// outright (frame-ancestors 'none'); a <meta> CSP can't, so IPFS gateways and
// other hosts that can't send that header rely on this check.

export function isFramed(win: Pick<Window, 'self' | 'top'> = window): boolean {
	try {
		return win.self !== win.top;
	} catch {
		// Some browsers throw on a cross-origin top; that is a frame too
		return true;
	}
}

// Mock for $app/paths, matching SvelteKit 3 with no base path configured: a
// pathname ('loan/close') resolves to '/loan/close', and a route ID ('/loan')
// comes back as is, its parameters filled in ('/earn/[pool]' with { pool:
// 'eth' } is '/earn/eth'). base and assets no longer exist in Kit 3.
export function resolve(path: string, params: Record<string, string> = {}): string {
	const filled = path.replace(/\[(\w+)\]/g, (match, name: string) => params[name] ?? match);
	return filled.startsWith('/') ? filled : `/${filled}`;
}

// A file in static/, served from the root when no base path is configured
export function asset(file: string): string {
	return `/${file.replace(/^\//, '')}`;
}

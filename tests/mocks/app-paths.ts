// Mock for $app/paths — `resolve` is identity here so assertions can match the
// route string the page asked for.
export const base = '';
export const assets = '';
export function resolve(path: string): string {
	return path;
}

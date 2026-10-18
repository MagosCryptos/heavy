import { describe, it, expect } from 'vitest';
import { readFileSync } from 'fs';

/**
 * static/_headers is what Netlify and Cloudflare Pages send. Some of it has
 * no fallback on a host that ignores the file (README, Deploying).
 */

function headersFor(path: string): Map<string, string> {
	const headers = new Map<string, string>();
	let current: string | null = null;
	for (const line of readFileSync('static/_headers', 'utf8').split('\n')) {
		if (line.trim() === '' || line.startsWith('#')) continue;
		if (!line.startsWith(' ') && !line.startsWith('\t')) {
			current = line.trim();
		} else if (current === path) {
			const [name, ...value] = line.trim().split(':');
			headers.set(name!.toLowerCase(), value.join(':').trim());
		}
	}
	return headers;
}

describe('static/_headers', () => {
	const all = headersFor('/*');

	it('refuses framing', () => {
		expect(all.get('content-security-policy')).toBe("frame-ancestors 'none'");
		expect(all.get('x-frame-options')).toBe('DENY');
	});

	it('sends no referrer, and stops content sniffing', () => {
		expect(all.get('referrer-policy')).toBe('no-referrer');
		expect(all.get('x-content-type-options')).toBe('nosniff');
	});
});

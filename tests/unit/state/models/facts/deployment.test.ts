import { describe, it, expect, vi } from 'vitest';

vi.mock('#lib/internals/web3/env.js', () => ({ YBOLD_URL: 'https://yearn.example/ybold' }));

const { yboldLink } = await import('#lib/state/models/facts/deployment.js');

describe('yboldLink', () => {
	it("is the Liquity API's link when it is https", () => {
		expect(yboldLink('https://app.example/ybold')).toBe('https://app.example/ybold');
	});

	it('is the configured Yearn page when the API gives none, or one that is not https', () => {
		expect(yboldLink(undefined)).toBe('https://yearn.example/ybold');
		expect(yboldLink(null)).toBe('https://yearn.example/ybold');
		expect(yboldLink('javascript:alert(1)')).toBe('https://yearn.example/ybold');
		expect(yboldLink('http://app.example/ybold')).toBe('https://yearn.example/ybold');
	});
});

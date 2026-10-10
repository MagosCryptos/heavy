import { describe, it, expect } from 'vitest';
import { getAppMetadata } from '#lib/web3/appkit.js';

describe('getAppMetadata', () => {
	it('gives wallets an absolute URL to an icon the build ships', () => {
		// The icon used to be '/favicon.svg': not absolute, and the file was
		// a bundled asset (inlined as a data URI), not one served at that path
		const [icon] = getAppMetadata().icons;

		expect(icon).toBe(new URL('/favicon.svg', window.location.href).href);
		expect(Object.keys(import.meta.glob('/static/*.svg'))).toContain('/static/favicon.svg');
	});
});

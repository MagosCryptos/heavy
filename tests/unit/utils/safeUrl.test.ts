import { describe, it, expect } from 'vitest';
import { httpsUrl } from '#lib/utils/safeUrl.js';

describe('httpsUrl', () => {
	it('keeps an https URL as given', () => {
		expect(httpsUrl('https://bolder.cash/rate-strategies?f=bold')).toBe(
			'https://bolder.cash/rate-strategies?f=bold'
		);
	});

	it.each([
		'javascript:alert(1)',
		' JavaScript:alert(1)',
		'data:text/html,<script>alert(1)</script>',
		'http://example.com',
		'//example.com',
		'/relative',
		'not a url',
		''
	])('rejects %j', (value) => {
		expect(httpsUrl(value)).toBeUndefined();
	});

	it('rejects a value that is not a string', () => {
		expect(httpsUrl(undefined)).toBeUndefined();
		expect(httpsUrl({ toString: () => 'https://x.example' })).toBeUndefined();
	});
});

import { describe, it, expect } from 'vitest';
import { readdirSync } from 'fs';

// The stores sit in three directories, by whose data they hold: the connected
// account's (account/), the protocol's, the same for every visitor
// (protocol/), or the data sources' own state (sources/)
describe('where a store lives', () => {
	it('is one of the three directories: only the barrel and its notes sit beside them', () => {
		expect(readdirSync('src/lib/stores').sort()).toEqual(
			['CLAUDE.md', 'account', 'index.ts', 'protocol', 'sources'].sort()
		);
	});
});

import { describe, it, expect } from 'vitest';
import { readdirSync } from 'fs';

// The state objects sit in three directories, by whose data they hold: the connected
// account's (account/), the protocol's, the same for every visitor
// (protocol/), or the data sources' own state (sources/)
describe('where a state object lives', () => {
	it('is one of the three directories: only the barrel and its notes sit beside them', () => {
		expect(readdirSync('src/lib/state').sort()).toEqual(
			['CLAUDE.md', 'account', 'index.ts', 'protocol', 'sources'].sort()
		);
	});
});

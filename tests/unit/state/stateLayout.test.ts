import { describe, it, expect } from 'vitest';
import { readdirSync } from 'fs';

// The state objects sit in three directories, by whose data they hold: the connected
// account's (account/), the protocol's, the same for every visitor
// (protocol/), or the data sources' own state (sources/). Beside them, models/
// holds what a page or a component makes for itself, which is no state object
// and is not in the barrel
describe('where a state object lives', () => {
	it('is one of the three directories: only the barrel, its notes and models/ sit beside them', () => {
		expect(readdirSync('src/lib/state').sort()).toEqual(
			['CLAUDE.md', 'account', 'index.ts', 'models', 'protocol', 'sources'].sort()
		);
	});
});

import { describe, it, expect } from 'vitest';
import { parseKnownDelegates } from '#lib/utils/knownDelegates.js';

const ADDRESS = '0x1111111111111111111111111111111111111111';

describe('parseKnownDelegates', () => {
	it('keeps a well-formed group and its strategies', () => {
		const group = {
			name: 'Group',
			url: 'https://group.example',
			strategies: [{ name: 'Safe', address: ADDRESS, branches: ['ETH'], hide: true }]
		};

		expect(parseKnownDelegates([group])).toEqual([group]);
	});

	it('gives a strategy with no name an empty one, so the group names it alone', () => {
		const [group] = parseKnownDelegates([
			{ name: 'Group', strategies: [{ address: ADDRESS, branches: ['ETH'] }] }
		]);

		expect(group?.strategies[0]?.name).toBe('');
	});

	it('drops a strategy whose address is not one, or whose branches are not all text', () => {
		const [group] = parseKnownDelegates([
			{
				name: 'Group',
				strategies: [
					{ name: 'bad address', address: '0x123', branches: ['ETH'] },
					{ name: 'bad branches', address: ADDRESS, branches: ['ETH', 3] },
					{ name: 'no branches', address: ADDRESS },
					{ name: 'good', address: ADDRESS, branches: ['ETH'] }
				]
			}
		]);

		expect(group?.strategies.map((s) => s.name)).toEqual(['good']);
	});

	it('drops a group with no name or no strategies list', () => {
		expect(parseKnownDelegates([{ strategies: [] }, { name: 'No list' }, 'text', null])).toEqual(
			[]
		);
	});

	it('drops a group link that is not https', () => {
		const [group] = parseKnownDelegates([
			{ name: 'Group', url: 'javascript:alert(1)', strategies: [] }
		]);

		expect(group?.url).toBeUndefined();
	});

	it('refuses what is not a list', () => {
		expect(() => parseKnownDelegates({ name: 'Group' })).toThrow();
	});
});

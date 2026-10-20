import { describe, it, expect, vi, afterEach } from 'vitest';
import { fetchAirdropVaults, parseAirdropVaults } from '#lib/internals/earn/airdropVaults.js';

const LIST = 'https://api.liquity.org/v2/airdrop-vaults/ethereum.json';
const IPOR = 'https://app.ipor.io/fusion/ethereum/0xb9e806e8f2d94c015ffefa90cd24ecce18f1663c';

describe('parseAirdropVaults', () => {
	// The live list, as served
	it('resolves a relative icon against the list URL', () => {
		const vaults = parseAirdropVaults(
			[{ name: 'IPOR Liquity ETH Carry', link: IPOR, icon: '/v2/airdrop-vaults/icons/ipor.svg' }],
			LIST
		);
		expect(vaults).toEqual([
			{
				name: 'IPOR Liquity ETH Carry',
				link: IPOR,
				icon: 'https://api.liquity.org/v2/airdrop-vaults/icons/ipor.svg'
			}
		]);
	});

	it.each([
		'javascript:alert(1)',
		'http://app.ipor.io/fusion',
		'data:text/html,x',
		'not a url',
		42
	])('drops an entry linking %j', (link) => {
		const vaults = parseAirdropVaults(
			[
				{ name: 'Bad', link, icon: '' },
				{ name: 'Good', link: IPOR, icon: '' }
			],
			LIST
		);
		expect(vaults.map((v) => v.name)).toEqual(['Good']);
	});

	// The CSP lets images load from the list's origin only
	it.each([
		'https://evil.example/icon.svg',
		'//evil.example/icon.svg',
		'http://api.liquity.org/icon.svg',
		'data:image/svg+xml,<svg/>',
		'javascript:alert(1)'
	])('drops an icon at %j, keeping the vault', (icon) => {
		const [vault] = parseAirdropVaults([{ name: 'Vault', link: IPOR, icon }], LIST);
		expect(vault).toEqual({ name: 'Vault', link: IPOR, icon: null });
	});

	it('keeps an absolute icon on the list origin', () => {
		const [vault] = parseAirdropVaults(
			[{ name: 'Vault', link: IPOR, icon: 'https://api.liquity.org/icons/v.png' }],
			LIST
		);
		expect(vault!.icon).toBe('https://api.liquity.org/icons/v.png');
	});

	it('drops entries without a name, and anything that isn’t an entry', () => {
		const vaults = parseAirdropVaults(
			[null, 'x', { link: IPOR }, { name: '  ', link: IPOR }, { name: ' Vault ', link: IPOR }],
			LIST
		);
		expect(vaults).toEqual([{ name: 'Vault', link: IPOR, icon: null }]);
	});

	it('rejects a body that isn’t a list', () => {
		expect(() => parseAirdropVaults({ vaults: [] }, LIST)).toThrow('Expected a JSON array');
	});
});

describe('fetchAirdropVaults', () => {
	afterEach(() => {
		vi.unstubAllGlobals();
	});

	it('fetches the list and resolves its icons against the URL it came from', async () => {
		const fetchMock = vi.fn().mockResolvedValue({
			ok: true,
			status: 200,
			json: async () => [{ name: 'Vault', link: IPOR, icon: 'icons/v.svg' }]
		});
		vi.stubGlobal('fetch', fetchMock);

		const vaults = await fetchAirdropVaults('https://lists.example/airdrop/vaults.json');

		expect(fetchMock.mock.calls[0]![0]).toBe('https://lists.example/airdrop/vaults.json');
		expect(vaults).toEqual([
			{ name: 'Vault', link: IPOR, icon: 'https://lists.example/airdrop/icons/v.svg' }
		]);
	});
});

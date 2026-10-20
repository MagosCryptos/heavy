import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';

/**
 * The About modal (upstream About.tsx): the build, its data sources and its
 * contracts. Keyed URLs are shown, and copied, by origin only.
 */

const RPC = 'https://rpc.example/v2/SECRETKEY';
const SUBGRAPH = 'https://gateway.thegraph.com/api/SUBKEY/subgraphs/id/Bold';
const SAFE = 'https://safe.example/api?apikey=SAFEKEY';
const SBOLD = '0x50Bd66D59911F5e086Ec87aE43C811e0D059DD11';

let env: Record<string, string>;
let clipboard: string[];
let cleanup: (() => void) | null = null;

async function mountModal() {
	vi.doMock('$app/env/public', async (importOriginal) => ({
		...(await importOriginal<Record<string, string>>()),
		...env
	}));
	const { mount, unmount, flushSync } = await import('svelte');
	const AboutModal = (await import('#lib/components/layout/AboutModal.svelte')).default;
	const target = document.createElement('div');
	document.body.appendChild(target);
	const component = mount(AboutModal, { target, props: { open: true } });
	flushSync();
	cleanup = () => {
		unmount(component);
		target.remove();
		cleanup = null;
	};
	return { target, flushSync };
}

const text = (el: Element) => el.textContent!.replace(/\s+/g, ' ');

function rowValue(target: HTMLElement, label: string) {
	const row = [...target.querySelectorAll('.row')].find(
		(r) => r.querySelector('dt')?.textContent?.trim() === label
	);
	return row?.querySelector('dd')?.textContent?.replace(/\s+/g, ' ').trim();
}

beforeEach(() => {
	vi.resetModules();
	localStorage.clear();
	env = {
		PUBLIC_CHAIN_RPC_URL: RPC,
		PUBLIC_SUBGRAPH_URL: SUBGRAPH,
		PUBLIC_SAFE_API_URL: SAFE,
		PUBLIC_CONTRACT_SBOLD: ''
	};
	clipboard = [];
	Object.defineProperty(navigator, 'clipboard', {
		configurable: true,
		value: { writeText: async (value: string) => void clipboard.push(value) }
	});
});

afterEach(() => {
	cleanup?.();
	vi.doUnmock('$app/env/public');
	vi.resetModules();
	localStorage.clear();
});

describe('AboutModal', () => {
	it('shows keyed URLs by origin only, on screen and in the copy', async () => {
		const { target, flushSync } = await mountModal();

		expect(rowValue(target, 'RPC')).toBe('https://rpc.example');
		expect(rowValue(target, 'Subgraph')).toBe('https://gateway.thegraph.com');
		expect(rowValue(target, 'Safe Transaction Service')).toBe('https://safe.example');
		for (const key of ['SECRETKEY', 'SUBKEY', 'SAFEKEY']) {
			expect(target.innerHTML).not.toContain(key);
		}

		[...target.querySelectorAll('button')].find((b) => b.textContent?.trim() === 'Copy')!.click();
		await vi.waitFor(() => expect(clipboard).toHaveLength(1));
		flushSync();
		for (const key of ['SECRETKEY', 'SUBKEY', 'SAFEKEY']) {
			expect(clipboard[0]).not.toContain(key);
		}
		const copied = JSON.parse(clipboard[0]!);
		expect(copied.dataSources).toEqual({
			rpc: 'https://rpc.example',
			subgraph: 'https://gateway.thegraph.com',
			customRpc: false,
			customSubgraph: false
		});
		await vi.waitFor(() => {
			flushSync();
			expect(text(target)).toContain('Copied');
		});
	});

	it("shows a user's own RPC by origin, marked as theirs", async () => {
		localStorage.setItem('heavy:rpc-override', 'https://eth-mainnet.g.alchemy.com/v2/USERKEY');
		const { target } = await mountModal();

		expect(rowValue(target, 'RPC')).toBe('https://eth-mainnet.g.alchemy.com yours');
		expect(target.innerHTML).not.toContain('USERKEY');
	});

	it('lists every configured contract, each linked to the explorer', async () => {
		const { target } = await mountModal();
		const { PROTOCOL_CONTRACTS, BRANCHES } = await import('#lib/internals/web3/env.js');
		const links = [...target.querySelectorAll<HTMLAnchorElement>('a')].map((a) => a.href);

		const addresses = [
			...Object.values(PROTOCOL_CONTRACTS),
			...BRANCHES.flatMap((b) => Object.values(b.contracts))
		];
		expect(addresses).toHaveLength(10 + 3 * 11);
		for (const address of addresses) {
			expect(links).toContain(`https://etherscan.io/address/${address}`);
		}
		expect([...target.querySelectorAll('.table-title')].map((t) => t.textContent?.trim())).toEqual([
			'Config',
			'Liquity V2 contracts',
			'Branch contracts: ETH',
			'Branch contracts: WSTETH',
			'Branch contracts: RETH'
		]);
	});

	it('lists sBOLD among the contracts when it is on', async () => {
		env.PUBLIC_CONTRACT_SBOLD = SBOLD;
		const { target } = await mountModal();

		expect(rowValue(target, 'sBOLD')).toBe('On');
		expect(rowValue(target, 'SBOLD')).toBe(SBOLD);
	});

	it('names the version, the commits and the price source', async () => {
		const { target } = await mountModal();

		expect(rowValue(target, 'Version')).toBe('v0.0.1');
		expect(rowValue(target, 'Commit (app)')).toBe('5b39091');
		expect(rowValue(target, 'Commit (contracts)')).toBe('c8a5a4ee');
		const commit = [...target.querySelectorAll<HTMLAnchorElement>('a')].find(
			(a) => a.textContent === 'c8a5a4ee'
		)!;
		expect(commit.href).toBe(
			'https://github.com/liquity/bold/tree/c8a5a4ee2e9dc024905856b6698a77d849c68c7e'
		);
		expect(commit.rel).toBe('noopener noreferrer');
		expect(rowValue(target, 'Chain')).toBe('Ethereum (1)');
		expect(rowValue(target, 'Price data')).toBe("Chainlink, through Liquity's PriceFeed");
		expect(rowValue(target, 'sBOLD')).toBe('Off');
		expect(rowValue(target, 'Airdrop vaults')).toBe('Not set');
	});

	// The governance API gets the address in the URL path, so it is named
	// (the subgraph is the fallback for it)
	describe('where the address goes', () => {
		const recipients = (target: HTMLElement) =>
			[...target.querySelectorAll('.recipients li')].map((li) => text(li));

		it('names the RPC, the subgraph, the governance API and WalletConnect, by origin', async () => {
			env.PUBLIC_LIQUITY_GOVERNANCE_URL = 'https://api.liquity.org/v2/governance?key=GOVKEY';
			const { target } = await mountModal();

			const list = recipients(target);
			expect(list).toHaveLength(4);
			expect(list[0]).toContain('RPC https://rpc.example');
			expect(list[1]).toContain('Subgraph https://gateway.thegraph.com');
			expect(list[2]).toContain('Liquity governance API https://api.liquity.org');
			expect(list[2]).toContain('your address is in the request URL');
			expect(list[2]).toContain('vote, unstake and bribes pages');
			expect(list[3]).toContain('WalletConnect RPC https://rpc.walletconnect.org');
			for (const key of ['SECRETKEY', 'SUBKEY', 'GOVKEY']) {
				expect(target.innerHTML).not.toContain(key);
			}
		});

		it('leaves out what is not configured', async () => {
			env.PUBLIC_WALLET_CONNECT_PROJECT_ID = '';
			const { target } = await mountModal();

			expect(recipients(target).map((r) => r.split(' ')[0])).toEqual(['RPC', 'Subgraph']);
		});

		it('is in the copy as well', async () => {
			env.PUBLIC_LIQUITY_GOVERNANCE_URL = 'https://api.liquity.org/v2/governance';
			const { target } = await mountModal();

			[...target.querySelectorAll('button')].find((b) => b.textContent?.trim() === 'Copy')!.click();
			await vi.waitFor(() => expect(clipboard).toHaveLength(1));
			expect(
				JSON.parse(clipboard[0]!).addressRecipients.map((r: { name: string }) => r.name)
			).toEqual(['RPC', 'Subgraph', 'Liquity governance API', 'WalletConnect RPC']);
		});
	});
});

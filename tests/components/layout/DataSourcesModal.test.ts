import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';

/**
 * The Data sources modal checks a URL before saving it, then stores it and
 * reloads. Upstream saved any http(s) URL as typed.
 */

const OWN_SUBGRAPH = 'https://gateway.thegraph.com/api/my-key/subgraphs/id/BoldSubgraphId';

let dataSources: { open: boolean; rpcOverride: string | null; subgraphOverride: string | null };
let verifyRpc: ReturnType<typeof vi.fn>;
let verifySubgraph: ReturnType<typeof vi.fn>;
let writeDataSources: ReturnType<typeof vi.fn>;
let reloadPage: ReturnType<typeof vi.fn>;
let cleanup: (() => void) | null = null;

async function mountModal(overrides: Partial<typeof dataSources> = {}) {
	const { createReactiveState } = await import('../../mocks/reactiveState.svelte.js');
	dataSources = createReactiveState({
		open: true,
		rpcOverride: null,
		subgraphOverride: null,
		...overrides
	});
	vi.doMock('#lib/state/index.js', () => ({ dataSources }));

	const { mount, unmount, flushSync } = await import('svelte');
	const Modal = (await import('#lib/components/layout/DataSourcesModal.svelte')).default;
	const target = document.createElement('div');
	document.body.appendChild(target);
	const component = mount(Modal, { target });
	flushSync();
	cleanup = () => {
		unmount(component);
		target.remove();
		cleanup = null;
	};
	return { target, flushSync };
}

function type(target: HTMLElement, label: string, value: string) {
	const field = [...target.querySelectorAll('.input-wrapper')].find(
		(el) => el.querySelector('label')?.textContent === label
	)!;
	const input = field.querySelector('input')!;
	input.value = value;
	input.dispatchEvent(new Event('input', { bubbles: true }));
	return field;
}

function submitButton(target: HTMLElement) {
	return target.querySelector<HTMLButtonElement>('button[type="submit"]')!;
}

beforeEach(() => {
	vi.resetModules();
	verifyRpc = vi.fn().mockResolvedValue(null);
	verifySubgraph = vi.fn().mockResolvedValue(null);
	writeDataSources = vi.fn();
	reloadPage = vi.fn();
	vi.doMock('#lib/internals/web3/dataSourceOverride.js', async (importOriginal) => ({
		...(await importOriginal<typeof import('#lib/internals/web3/dataSourceOverride.js')>()),
		verifyRpc,
		verifySubgraph,
		writeDataSources,
		reloadPage
	}));
});

afterEach(() => {
	cleanup?.();
	vi.resetModules();
});

describe('DataSourcesModal', () => {
	// Another site on the gateway's origin could write what is saved
	it('does not save on a shared gateway path, and says why', async () => {
		history.replaceState(null, '', '/ipfs/bafytest/');
		try {
			const { target, flushSync } = await mountModal();
			type(target, 'RPC URL', 'https://eth.drpc.org/');
			flushSync();

			expect(submitButton(target).disabled).toBe(true);
			expect(target.textContent?.replace(/\s+/g, ' ')).toContain(
				'This copy is served from a shared IPFS gateway path'
			);
		} finally {
			history.replaceState(null, '', '/');
		}
	});

	it('warns that a malicious RPC can lie', async () => {
		const { target } = await mountModal();
		const text = target.textContent?.replace(/\s+/g, ' ');
		expect(text).toContain('Only use an RPC you trust');
		expect(text).toContain('make a harmful transaction look safe');
	});

	it('checks an RPC with the chain, stores it and reloads', async () => {
		const { target, flushSync } = await mountModal();
		type(target, 'RPC URL', ' https://eth-mainnet.g.alchemy.com/v2/KEY ');
		flushSync();

		submitButton(target).click();

		await vi.waitFor(() => expect(reloadPage).toHaveBeenCalled());
		expect(verifyRpc).toHaveBeenCalledWith('https://eth-mainnet.g.alchemy.com/v2/KEY', 1);
		expect(writeDataSources).toHaveBeenCalledWith({
			rpc: 'https://eth-mainnet.g.alchemy.com/v2/KEY',
			subgraph: null
		});
	});

	it('refuses a host the page’s CSP would block, without asking it anything', async () => {
		const { target, flushSync } = await mountModal();
		const field = type(target, 'RPC URL', 'https://rpc.attacker.example/');
		flushSync();

		submitButton(target).click();
		// Long enough for a save that went ahead to reach the state object
		await new Promise((resolve) => setTimeout(resolve, 0));
		flushSync();

		expect(field.textContent).toContain('This app can’t reach that host.');
		expect(verifyRpc).not.toHaveBeenCalled();
		expect(writeDataSources).not.toHaveBeenCalled();
		expect(reloadPage).not.toHaveBeenCalled();
	});

	it('says why it won’t save an RPC for another chain', async () => {
		verifyRpc.mockResolvedValue('That RPC serves chain 11155111, not chain 1.');
		const { target, flushSync } = await mountModal();
		const field = type(target, 'RPC URL', 'https://ethereum-sepolia-rpc.publicnode.com');
		flushSync();

		submitButton(target).click();

		await vi.waitFor(() =>
			expect(field.textContent).toContain('That RPC serves chain 11155111, not chain 1.')
		);
		expect(writeDataSources).not.toHaveBeenCalled();
		expect(reloadPage).not.toHaveBeenCalled();
	});

	it('refuses another subgraph on the app’s gateway, without asking it anything', async () => {
		const { target, flushSync } = await mountModal();
		const field = type(
			target,
			'Subgraph URL',
			'https://gateway.thegraph.com/api/my-key/subgraphs/id/AnotherSubgraphId'
		);
		flushSync();

		submitButton(target).click();
		await new Promise((resolve) => setTimeout(resolve, 0));
		flushSync();

		expect(field.textContent).toContain('That is a different subgraph.');
		expect(verifySubgraph).not.toHaveBeenCalled();
		expect(writeDataSources).not.toHaveBeenCalled();
		expect(reloadPage).not.toHaveBeenCalled();
	});

	it('says the subgraph has to be the app’s own, with the user’s key', async () => {
		const { target } = await mountModal();
		expect(target.textContent?.replace(/\s+/g, ' ')).toContain(
			'Yours has to be the app’s subgraph on https://gateway.thegraph.com, with your own key.'
		);
	});

	it('checks a subgraph on the app’s gateway and keeps the stored RPC as it is', async () => {
		const { target, flushSync } = await mountModal({ rpcOverride: 'https://eth.drpc.org/' });
		type(target, 'Subgraph URL', OWN_SUBGRAPH);
		flushSync();

		submitButton(target).click();

		await vi.waitFor(() => expect(reloadPage).toHaveBeenCalled());
		expect(verifySubgraph).toHaveBeenCalledWith(OWN_SUBGRAPH);
		expect(verifyRpc).not.toHaveBeenCalled();
		expect(writeDataSources).toHaveBeenCalledWith({
			rpc: 'https://eth.drpc.org/',
			subgraph: OWN_SUBGRAPH
		});
	});

	it('goes back to the app’s RPC when the field is emptied', async () => {
		const { target, flushSync } = await mountModal({ rpcOverride: 'https://eth.drpc.org/' });
		expect(submitButton(target).disabled).toBe(true);
		type(target, 'RPC URL', '');
		flushSync();
		expect(submitButton(target).textContent?.trim()).toBe('Reset & Reload');

		submitButton(target).click();

		await vi.waitFor(() => expect(reloadPage).toHaveBeenCalled());
		expect(writeDataSources).toHaveBeenCalledWith({ rpc: null, subgraph: null });
	});
});

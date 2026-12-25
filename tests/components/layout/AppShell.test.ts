import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import type { WalletAnswer } from 'web3state-svelte';
import { mount, unmount, createRawSnippet, flushSync } from 'svelte';
import AppShell from '#lib/components/layout/AppShell.svelte';
import { subgraphHealth, rpcHealth, chainHead } from '#lib/state/index.js';
import { holdPrices, holdSafetyMode, holdShellState, holdShutdown } from '../../mocks/heldState.js';
import { tellLayerSettings } from '../../mocks/flowContext.js';
import { blockAt } from 'web3state-svelte/testing/stand-ins';

// The flow context AppShell makes and sets, for the test that starts a flow in
// it: the app's own class, with a recipe of the test's
const shell = vi.hoisted(() => ({
	flowContext: null as InstanceType<
		typeof import('#lib/state/transactions/flowContext.svelte.js').FlowContext
	> | null
}));
vi.mock('#lib/state/transactions/flowContext.svelte.js', async (importOriginal) => {
	const original =
		await importOriginal<typeof import('#lib/state/transactions/flowContext.svelte.js')>();
	class FlowContext extends original.FlowContext {
		constructor() {
			super({
				testRecipe: {
					title: 'Test flow',
					getSteps: async () => [
						{ id: 's1', label: 'Step 1', send: async () => '0x' as WalletAnswer }
					],
					getSuccessMessage: () => 'done'
				}
			});
			shell.flowContext = this;
		}
	}
	return { ...original, FlowContext };
});

// None of the account's transactions waits to be mined
vi.mock('@wagmi/core', async (importOriginal) => ({
	...(await importOriginal<typeof import('@wagmi/core')>())
}));
vi.mock('viem/actions', async (importOriginal) => ({
	...(await importOriginal<typeof import('viem/actions')>()),
	getBlock: async () => blockAt(1n),
	getTransactionCount: async () => 0
}));

// The socket the footer's block number comes from: a test pushes the heads
const heads = vi.hoisted(() => ({
	push: undefined as ((blockNumber: bigint) => void) | undefined
}));
vi.mock('#lib/internals/web3/index.js', async (importOriginal) => ({
	...(await importOriginal<typeof import('#lib/internals/web3/index.js')>()),
	// What startFlow asks the chain before a flow's first step
	isSafeAccount: async () => false,
	readSentTransaction: async () => null,
	watchHeads: (_url: string, onHead: (head: { number: bigint; hash: `0x${string}` }) => void) => {
		// A head is pushed by its number; its hash is that number again
		heads.push = (number) => onHead({ number, hash: `0x${number.toString(16).padStart(64, '0')}` });
		return () => {};
	}
}));

const mainContent = createRawSnippet(() => ({ render: () => '<span>Main content</span>' }));

function resetBannerState() {
	// The shell's banners show these on every page: held, they are not read
	holdShellState();
	subgraphHealth.isDown = false;
	rpcHealth.isDown = false;
}

describe('AppShell', () => {
	beforeEach(resetBannerState);
	afterEach(resetBannerState);

	it('renders the page between the top bar and the bottom bar', () => {
		const target = document.createElement('div');
		const component = mount(AppShell, {
			target,
			props: { children: mainContent }
		});

		const order = [...target.querySelectorAll('.topbar, .main, .bottombar')].map(
			(el) => el.classList[0]
		);
		expect(order).toEqual(['topbar', 'main', 'bottombar']);
		expect(target.querySelector('.main')?.textContent).toContain('Main content');

		unmount(component);
	});

	// A keyboard user tabbed through every banner and the top bar to reach a page
	describe('the skip link', () => {
		const withMain = createRawSnippet(() => ({
			render: () => '<main id="main-content" tabindex="-1">Main content</main>'
		}));

		it('is the first thing in the page, and goes to the page’s main', () => {
			const target = document.createElement('div');
			document.body.appendChild(target);
			const component = mount(AppShell, { target, props: { children: withMain } });
			flushSync();

			const focusables = target.querySelectorAll('a[href], button');
			const link = target.querySelector<HTMLAnchorElement>('.skip-link')!;
			expect(focusables[0]).toBe(link);
			expect(link.textContent?.trim()).toBe('Skip to content');
			expect(link.getAttribute('href')).toBe('#main-content');

			const click = new MouseEvent('click', { bubbles: true, cancelable: true });
			link.dispatchEvent(click);
			expect(document.activeElement).toBe(target.querySelector('#main-content'));
			expect(click.defaultPrevented).toBe(true);

			unmount(component);
			target.remove();
		});

		it('leaves the click to the browser when the page has no main', () => {
			const target = document.createElement('div');
			document.body.appendChild(target);
			const component = mount(AppShell, { target, props: { children: mainContent } });

			const click = new MouseEvent('click', { bubbles: true, cancelable: true });
			target.querySelector('.skip-link')!.dispatchEvent(click);
			expect(click.defaultPrevented).toBe(false);

			unmount(component);
			target.remove();
		});
	});

	// Pushed over the RPC's WebSocket (state/chainHead)
	describe('the footer’s block number', () => {
		it('shows the latest block, linked to its page on the explorer', () => {
			const stop = chainHead.start();
			heads.push!(26522198n);
			const target = document.createElement('div');
			const component = mount(AppShell, { target, props: { children: mainContent } });

			const link = target.querySelector<HTMLAnchorElement>('.app-footer a.block-number')!;
			expect(link.textContent?.trim()).toBe('Block 26,522,198');
			expect(link.getAttribute('href')).toBe('https://etherscan.io/block/26522198');

			heads.push!(26522199n);
			flushSync();
			expect(link.textContent?.trim()).toBe('Block 26,522,199');

			unmount(component);
			stop();
		});

		it('shows none while no block has been pushed', () => {
			const target = document.createElement('div');
			const component = mount(AppShell, { target, props: { children: mainContent } });

			expect(target.querySelector('.app-footer')?.textContent).not.toContain('Block');

			unmount(component);
		});
	});

	it('renders no banners when all state objects are inactive', () => {
		const target = document.createElement('div');
		const component = mount(AppShell, {
			target,
			props: { children: mainContent }
		});

		expect(target.querySelectorAll('.info-banner')).toHaveLength(0);

		unmount(component);
	});

	it('renders active banners above the top bar', () => {
		subgraphHealth.isDown = true;

		const target = document.createElement('div');
		const component = mount(AppShell, {
			target,
			props: { children: mainContent }
		});

		const banner = target.querySelector('.info-banner');
		const topbar = target.querySelector('.topbar');
		expect(banner).toBeTruthy();
		expect(topbar).toBeTruthy();
		// Banner precedes the top bar in DOM order
		expect(
			banner!.compareDocumentPosition(topbar!) & Node.DOCUMENT_POSITION_FOLLOWING
		).toBeTruthy();

		unmount(component);
	});

	it('renders the RPC banner when the RPC is down', () => {
		rpcHealth.isDown = true;

		const target = document.createElement('div');
		const component = mount(AppShell, {
			target,
			props: { children: mainContent }
		});

		const banners = [...target.querySelectorAll('.info-banner')];
		expect(banners).toHaveLength(1);
		expect(banners[0]?.textContent).toContain('RPC connection error');

		unmount(component);
	});

	it('stacks banners in rpc -> subgraph -> safety -> shutdown order', () => {
		rpcHealth.isDown = true;
		subgraphHealth.isDown = true;
		holdSafetyMode([
			{
				branchId: 1,
				symbol: 'WSTETH',
				isBelowCcr: true,
				totals: { totalColl: 14n, totalDebt: 10n, price: 10n ** 18n, ccr: 16n * 10n ** 17n }
			}
		]);
		holdShutdown([{ branchId: 0, symbol: 'ETH', shutdownTime: 1750000000, isShutdown: true }]);

		const target = document.createElement('div');
		const component = mount(AppShell, {
			target,
			props: { children: mainContent }
		});

		const banners = [...target.querySelectorAll('.info-banner')];
		expect(banners).toHaveLength(4);
		expect(banners[0]?.textContent).toContain('RPC connection error');
		expect(banners[1]?.textContent).toContain('The Graph');
		expect(banners[2]?.textContent).toContain('Safety Mode');
		expect(banners[3]?.textContent).toContain('Shutdown Mode');

		unmount(component);
	});

	// An oracle failure is the sooner danger: borrowing on the branch already
	// reverts, ahead of what Safety Mode or a shutdown will say
	it('shows an oracle failure after the data-source banners and before safety mode', () => {
		subgraphHealth.isDown = true;
		holdPrices({ oracleFailed: { ETH: false, WSTETH: false, RETH: true } });
		holdSafetyMode([
			{
				branchId: 1,
				symbol: 'WSTETH',
				isBelowCcr: true,
				totals: { totalColl: 14n, totalDebt: 10n, price: 10n ** 18n, ccr: 16n * 10n ** 17n }
			}
		]);

		const target = document.createElement('div');
		const component = mount(AppShell, { target, props: { children: mainContent } });

		const banners = [...target.querySelectorAll('.info-banner')];
		expect(
			banners.map((b) => /The Graph|oracle failure|Safety Mode/i.exec(b.textContent ?? '')?.[0])
		).toEqual(['The Graph', 'oracle failure', 'Safety Mode']);

		unmount(component);
	});

	// Each page mounted its own modal, so leaving the page mid-flow (browser
	// Back, say) left the flow running with nothing on screen, and the
	// wallet then prompted for step 2 with no context
	it('shows the transaction modal itself, whatever page is inside it', async () => {
		const target = document.createElement('div');
		const component = mount(AppShell, {
			target,
			props: { children: mainContent }
		});

		// What the root layout tells the layer, which this test mounts no part of
		await tellLayerSettings();
		const flowContext = shell.flowContext!;
		await flowContext.start({
			recipeId: 'test',
			account: '0x1111111111111111111111111111111111111111'
		} as never);
		flushSync();

		expect(target.querySelector('[role="dialog"]')?.textContent).toContain('Test flow');

		flowContext.dismiss();
		unmount(component);
	});
});

describe('AppShell: data sources', () => {
	afterEach(() => {
		localStorage.clear();
		resetBannerState();
		vi.resetModules();
	});

	// Each import after a reset, so the state object reads the stored overrides
	// afresh and shares the shell's Svelte runtime
	async function mountFresh() {
		vi.resetModules();
		// The app's own flow context from here on: the one replaced above was
		// made with the Svelte runtime these tests leave behind
		vi.doUnmock('#lib/state/transactions/flowContext.svelte.js');
		const svelte = await import('svelte');
		const Shell = (await import('#lib/components/layout/AppShell.svelte')).default;
		const state = await import('#lib/state/index.js');
		// Held in the cache these fresh modules share, or the banners' state objects read
		(await import('../../mocks/heldState.js')).holdShellState();
		const target = document.createElement('div');
		document.body.appendChild(target);
		const component = svelte.mount(Shell, {
			target,
			props: { children: svelte.createRawSnippet(() => ({ render: () => '<span>x</span>' })) }
		});
		svelte.flushSync();
		return {
			target,
			state,
			flushSync: svelte.flushSync,
			unmount: () => {
				svelte.unmount(component);
				target.remove();
			}
		};
	}

	const dialogTitled = (target: HTMLElement, title: string) =>
		[...target.querySelectorAll('[role="dialog"]')].find(
			(el) => el.querySelector('.modal-title')?.textContent?.trim() === title
		);
	const dialog = (target: HTMLElement) => dialogTitled(target, 'Data Sources');

	// The data sources moved into the About modal (decision P12)
	it('opens About from the footer, and the Data sources modal from there', async () => {
		const { target, flushSync, unmount } = await mountFresh();
		const link = target.querySelector<HTMLButtonElement>('.app-footer button')!;
		expect(link.textContent?.trim()).toBe('About');
		expect(dialogTitled(target, 'About Heavy')).toBeUndefined();

		link.click();
		flushSync();
		const about = dialogTitled(target, 'About Heavy')!;
		expect(about).toBeDefined();
		expect(dialog(target)).toBeUndefined();

		[...about.querySelectorAll<HTMLButtonElement>('button')]
			.find((b) => b.textContent?.trim() === 'Change data sources')!
			.click();
		flushSync();

		expect(dialogTitled(target, 'About Heavy')).toBeUndefined();
		expect(dialog(target)).toBeDefined();
		unmount();
	});

	it('marks the footer link while a custom RPC is in use', async () => {
		localStorage.setItem('heavy:rpc-override', 'https://eth.drpc.org/');
		const { target, unmount } = await mountFresh();

		expect(target.querySelector('.app-footer')?.textContent?.replace(/\s+/g, ' ').trim()).toBe(
			'About custom data sources'
		);
		unmount();
	});

	// Upstream offers it there; Heavy's banner had only a TODO
	it('opens the modal from the RPC banner', async () => {
		const { target, state, flushSync, unmount } = await mountFresh();
		state.rpcHealth.isDown = true;
		flushSync();

		const button = [...target.querySelectorAll<HTMLButtonElement>('.info-banner button')].find(
			(b) => b.textContent?.trim() === 'Change RPC'
		)!;
		button.click();
		flushSync();

		expect(dialog(target)).toBeDefined();
		state.rpcHealth.isDown = false;
		unmount();
	});
});

// What the scenarios need of the app and the chain beyond the Playwright
// helper: a test wallet that records transactions and never sends them, a
// chain with a given state, and the checks the Playwright tier gets from its
// `watched` page (no uncaught error, no CSP violation). The work is in
// tests/e2e/wallet.ts, which both tiers share. List this helper after
// Playwright in the config: its _before needs the page Playwright opened.

import { expect, type Route } from '@playwright/test';
import { helper as Helper } from 'codeceptjs';
import { numberToHex, parseEther, type Hex } from 'viem';
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts';
import {
	RPC_URL,
	chooseTestWallet,
	env,
	installTestWallet,
	overrideState,
	sent,
	signed,
	refused,
	branchUnderCcr,
	branchAboveCcr,
	boldUnderPeg,
	balancerHolds,
	collateralHeld,
	boldHeld,
	rateChangedAgo,
	mergeOverrides
} from '../../e2e/wallet';

export interface TestWalletOptions {
	/**
	 * An existing account to connect as (a tour that reads the positions it
	 * holds on the chain), instead of a fresh key. The wallet can't sign for it,
	 * so it only reads.
	 */
	address?: Hex;
	/** ETH the account holds on the chain the app sees, as a decimal string: '100' */
	ethBalance?: string;
	/**
	 * A branch (0 ETH, 1 wstETH, 2 rETH) the chain reports as far under its
	 * critical ratio (Safety Mode): its ActivePool owes 1e30 BOLD
	 */
	branchUnderCcr?: 0 | 1 | 2;
	/**
	 * A branch the chain reports as far above its critical ratio, whatever
	 * mainnet says today: its ActivePool holds 1,000,000 of its collateral
	 */
	branchAboveCcr?: 0 | 1 | 2;
	/**
	 * BOLD under its peg on the Curve pool the leverage zappers swap through
	 * (1000 BOLD buys 980 USDC): mid-journey, a Multiply quote taken before it
	 * no longer fills
	 */
	boldUnderPeg?: boolean;
	/**
	 * What Balancer's vault holds of a branch's collateral (1 wstETH, 2 rETH),
	 * the most a zapper can flash-loan of it, as a decimal string:
	 * { branchId: 2, amount: '1.5' }
	 */
	balancerHolds?: { branchId: 1 | 2; amount: string };
	/**
	 * A branch's collateral token the account holds (1 wstETH, 2 rETH), and how
	 * much of it the branch's zapper may already spend, as decimal strings:
	 * { branchId: 1, balance: '10', approved: '10' }
	 */
	collateral?: { branchId: 1 | 2; balance: string; approved?: string };
	/**
	 * BOLD the account holds, as a decimal string, replacing what it really
	 * holds: '100000'. Mid-journey (haveChainState, with `owner`), BOLD it
	 * came by while the page was open
	 */
	bold?: { balance: string; owner?: Hex };
	/**
	 * A loan whose rate last changed `days` before the latest block (inside 7,
	 * an early change pays a fee), its id and the days as decimal strings, since
	 * a step's arguments are logged as JSON: { branchId: 1, troveId: '123', days: '1' }
	 */
	rateChanged?: { branchId: 0 | 1 | 2; troveId: string; days: string };
	/** The wallet refuses the first `n` transactions it is asked for, as a person pressing Reject */
	refuseTransactions?: number;
}

// A string, not a function: a function is serialized into the page after tsx
// has rewritten it
const WATCH_CSP = `
	window.__csp = [];
	document.addEventListener('securitypolicyviolation', (e) =>
		window.__csp.push(e.violatedDirective + ' ' + e.blockedURI)
	);
`;

type ChainState = Pick<
	TestWalletOptions,
	'branchUnderCcr' | 'branchAboveCcr' | 'boldUnderPeg' | 'balancerHolds' | 'bold'
>;

class AppHelper extends Helper {
	errors: string[] = [];
	scenarioFailed = false;
	// The scenario's overrides, once installed: more can land on them mid-journey
	chain: Awaited<ReturnType<typeof overrideState>> | null = null;

	_before() {
		this.errors = [];
		this.scenarioFailed = false;
		this.chain = null;
		const { Playwright } = this.helpers;
		Playwright.page.on('pageerror', (error: Error) =>
			this.errors.push(error.message.slice(0, 200))
		);
		return Playwright.browserContext.addInitScript(WATCH_CSP);
	}

	_failed() {
		this.scenarioFailed = true;
	}

	/**
	 * A chain in the given state. Before a page opens, with no haveTestWallet,
	 * the page has nobody to connect. Later in a journey it is a change that
	 * lands while the person is on the page, as another account's transaction
	 * would, on top of the state the scenario began with: every read from then
	 * on sees it.
	 */
	async haveChainState(options: ChainState) {
		await this.addChainState(await this.overridesFor(options));
	}

	/**
	 * An account the app can connect as ("Test Wallet" in the wallet modal): a
	 * fresh one, or `address`, on a chain with the given state. Call it before
	 * opening a page, once per scenario: the state is installed for every
	 * request the page makes.
	 */
	async haveTestWallet(options: TestWalletOptions = {}) {
		const { Playwright } = this.helpers;
		const context = Playwright.browserContext;
		const address = options.address ?? privateKeyToAccount(generatePrivateKey()).address;
		const overrides = await this.overridesFor(options, address);
		if (Object.keys(overrides).length) await this.addChainState(overrides);
		await installTestWallet(context, address, { refuse: options.refuseTransactions });
		return address;
	}

	// One route per scenario: Playwright answers with the newest route only
	private async addChainState(overrides: Parameters<typeof overrideState>[1]) {
		if (this.chain) this.chain.change(overrides);
		else this.chain = await overrideState(this.helpers.Playwright.browserContext, overrides);
	}

	private async overridesFor(options: TestWalletOptions, address?: Hex) {
		const parts: Parameters<typeof overrideState>[1][] = [];
		if (options.ethBalance && address) {
			parts.push({ [address]: { balance: numberToHex(parseEther(options.ethBalance)) } });
		}
		if (options.branchUnderCcr !== undefined) parts.push(branchUnderCcr(options.branchUnderCcr));
		if (options.branchAboveCcr !== undefined) parts.push(branchAboveCcr(options.branchAboveCcr));
		if (options.boldUnderPeg) parts.push(boldUnderPeg());
		if (options.balancerHolds) {
			const { branchId, amount } = options.balancerHolds;
			parts.push(balancerHolds(branchId, parseEther(amount)));
		}
		if (options.collateral && address) {
			const { branchId, balance, approved } = options.collateral;
			parts.push(
				collateralHeld(branchId, address, parseEther(balance), approved ? parseEther(approved) : 0n)
			);
		}
		const boldOwner = options.bold?.owner ?? address;
		if (options.bold && boldOwner)
			parts.push(boldHeld(boldOwner, parseEther(options.bold.balance)));
		if (options.rateChanged) {
			const { branchId, troveId, days } = options.rateChanged;
			const seconds = BigInt(Math.round(Number(days) * 86_400));
			parts.push(await rateChangedAgo(branchId, BigInt(troveId), seconds));
		}
		return mergeOverrides(...parts);
	}

	/** The modal's half of connecting, after the person pressed a Connect button on the page */
	async chooseTestWalletInModal() {
		await chooseTestWallet(this.helpers.Playwright.page);
	}

	/**
	 * Every request to the app's RPC (and WalletConnect's, which reads fall
	 * back to) or to its subgraph fails, as if the service were down. Call it
	 * before opening a page.
	 */
	async haveDataSourceDown(source: 'rpc' | 'subgraph') {
		const context = this.helpers.Playwright.browserContext;
		const subgraphHost = new URL(env.PUBLIC_SUBGRAPH_URL!).hostname;
		await context.route(
			(url: URL) =>
				source === 'rpc'
					? url.href.startsWith(RPC_URL) || url.hostname === 'rpc.walletconnect.org'
					: url.hostname === subgraphHost,
			(route: Route) => route.abort()
		);
	}

	/** A table row, by its accessible name, shows the text (waits for the app's live reads) */
	async waitForRowText(rowName: string, text: string | RegExp, sec = 40) {
		const row = this.helpers.Playwright.page.getByRole('row', { name: rowName });
		await expect(row).toContainText(text, { timeout: sec * 1000 });
	}

	/**
	 * The figure shown beside a label (a summary's "Upfront Fee") matches the
	 * pattern. A page that shows the label twice (a loan's header and the preview
	 * of its change) is read at the first.
	 */
	async waitForFigure(label: string, pattern: RegExp, sec = 40) {
		const labelled = this.helpers.Playwright.page
			.getByText(label, { exact: true })
			.first()
			.locator('..');
		await expect(labelled).toContainText(pattern, { timeout: sec * 1000 });
	}

	/** The figure shown beside a label, found as waitForFigure finds it, without the label */
	async grabFigure(label: string): Promise<string> {
		const labelled = this.helpers.Playwright.page
			.getByText(label, { exact: true })
			.first()
			.locator('..');
		return (await labelled.innerText()).replace(label, '').trim();
	}

	/**
	 * A button, by its accessible name, becomes enabled or disabled. Not
	 * waitForEnabled/waitForDisabled: given an XPath locator (which locate()
	 * builds) they eval it in the page, which the app's CSP forbids.
	 */
	async waitForButtonEnabled(name: string, sec = 10) {
		const button = this.helpers.Playwright.page.getByRole('button', { name });
		await expect(button).toBeEnabled({ timeout: sec * 1000 });
	}

	async waitForButtonDisabled(name: string, sec = 10) {
		const button = this.helpers.Playwright.page.getByRole('button', { name });
		await expect(button).toBeDisabled({ timeout: sec * 1000 });
	}

	/**
	 * Moves a slider, by its accessible name, to a value, as dragging it there
	 * would. Not fillField: it clicks the slider first, which sets it to
	 * wherever the click lands, its middle.
	 */
	async moveSlider(name: string, value: string) {
		const slider = this.helpers.Playwright.page.getByRole('slider', { name, exact: true });
		await slider.fill(value);
	}

	/** Waits until the test wallet was asked for `count` transactions, then returns them: { to, data, value } each */
	async waitForSentTransactions(count: number, sec = 20) {
		const { page } = this.helpers.Playwright;
		await expect.poll(async () => (await sent(page)).length, { timeout: sec * 1000 }).toBe(count);
		return sent(page);
	}

	/** Waits until the test wallet refused `count` transactions (haveTestWallet's `refuseTransactions`), then returns them */
	async waitForRefusedTransactions(count: number, sec = 20) {
		const { page } = this.helpers.Playwright;
		await expect
			.poll(async () => (await refused(page)).length, { timeout: sec * 1000 })
			.toBe(count);
		return refused(page);
	}

	/** The test wallet was asked for no transaction and no signature (a tour that only reads) */
	async seeWalletNotAsked() {
		const { page } = this.helpers.Playwright;
		expect(await sent(page), 'transactions the wallet was asked for').toEqual([]);
		expect(await signed(page), 'signatures the wallet was asked for').toEqual([]);
	}

	/**
	 * Fails the scenario on an uncaught page error or a CSP violation. Call it
	 * from After. A scenario that already failed keeps its own error: this
	 * one would replace it in the report.
	 */
	async seeNoPageErrors() {
		if (this.scenarioFailed) return;
		const csp: string[] = await this.helpers.Playwright.page
			.evaluate(() => (window as unknown as { __csp?: string[] }).__csp ?? [])
			.catch(() => []);
		if (csp.length) throw new Error(`CSP violations: ${csp.join('; ')}`);
		if (this.errors.length) throw new Error(`Uncaught page errors: ${this.errors.join('; ')}`);
	}
}

export default AppHelper;

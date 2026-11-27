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
	branchUnderCcr,
	branchAboveCcr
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
}

// A string, not a function: a function is serialized into the page after tsx
// has rewritten it
const WATCH_CSP = `
	window.__csp = [];
	document.addEventListener('securitypolicyviolation', (e) =>
		window.__csp.push(e.violatedDirective + ' ' + e.blockedURI)
	);
`;

class AppHelper extends Helper {
	errors: string[] = [];
	scenarioFailed = false;

	_before() {
		this.errors = [];
		this.scenarioFailed = false;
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
	 * A chain in the given state, and no wallet at all: the page has nobody to
	 * connect. Call it before opening a page, once per scenario, and not
	 * together with haveTestWallet (the overrides are installed once).
	 */
	async haveChainState(options: Pick<TestWalletOptions, 'branchUnderCcr' | 'branchAboveCcr'>) {
		const overrides = this.overridesFor(options);
		await overrideState(this.helpers.Playwright.browserContext, overrides);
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
		const overrides = this.overridesFor(options, address);
		if (Object.keys(overrides).length) await overrideState(context, overrides);
		await installTestWallet(context, address);
		return address;
	}

	private overridesFor(options: TestWalletOptions, address?: Hex) {
		const overrides: Parameters<typeof overrideState>[1] = {};
		if (options.ethBalance && address) {
			overrides[address] = { balance: numberToHex(parseEther(options.ethBalance)) };
		}
		if (options.branchUnderCcr !== undefined) {
			Object.assign(overrides, branchUnderCcr(options.branchUnderCcr));
		}
		if (options.branchAboveCcr !== undefined) {
			Object.assign(overrides, branchAboveCcr(options.branchAboveCcr));
		}
		return overrides;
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

	/** Waits until the test wallet was asked for `count` transactions, then returns them: { to, data, value } each */
	async waitForSentTransactions(count: number, sec = 20) {
		const { page } = this.helpers.Playwright;
		await expect.poll(async () => (await sent(page)).length, { timeout: sec * 1000 }).toBe(count);
		return sent(page);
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

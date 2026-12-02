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
	passHeads,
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
	poolLiquidated,
	collateralStashed,
	stabilityPool,
	mergeOverrides
} from '../../e2e/wallet';

// How long the app may take to draw what a step acts in: its shell after
// amOnPage, or the context a click names
const DRAW_MS = 20_000;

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
	/**
	 * A liquidation lands in a branch's stability pool (0 ETH, 1 wstETH, 2 rETH):
	 * every deposit in it halves, and its depositors gain collateral
	 */
	poolLiquidated?: 0 | 1 | 2;
	/**
	 * The account withdrew all of its deposit from a branch's pool and left
	 * `amount` of collateral stashed there, as a decimal string:
	 * { branchId: 0, amount: '0.05' }
	 */
	collateralStashed?: { branchId: 0 | 1 | 2; amount: string };
	/**
	 * Every read of the three stability pools fails, as if the RPC refused
	 * them; haveChainState({ poolReadsFail: false }) mid-journey lifts it
	 */
	poolReadsFail?: boolean;
	/** The wallet refuses the first `n` transactions it is asked for, as a person pressing Reject */
	refuseTransactions?: number;
}

/** The first amount in a figure's text ("B 1,000.0000 BOLD" is 1000), NaN when there is none */
export function amountIn(text: string): number {
	return Number(text.match(/\d[\d,]*(\.\d+)?/)?.[0].replace(/,/g, '') ?? NaN);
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
	| 'branchUnderCcr'
	| 'branchAboveCcr'
	| 'boldUnderPeg'
	| 'balancerHolds'
	| 'bold'
	| 'poolLiquidated'
	| 'poolReadsFail'
>;

const POOLS = [0, 1, 2].map((id) => stabilityPool(id as 0 | 1 | 2));
const failingFor = ({ poolReadsFail }: ChainState) =>
	poolReadsFail === undefined ? undefined : poolReadsFail ? POOLS : [];

class AppHelper extends Helper {
	errors: string[] = [];
	scenarioFailed = false;
	// The scenario's overrides, once installed: more can land on them mid-journey
	chain: Awaited<ReturnType<typeof overrideState>> | null = null;

	async _before() {
		this.errors = [];
		this.scenarioFailed = false;
		this.chain = null;
		const { Playwright } = this.helpers;
		Playwright.page.on('pageerror', (error: Error) =>
			this.errors.push(error.message.slice(0, 200))
		);
		// The heads the socket pushes hold still with the chain's state, once
		// a scenario installs some
		await passHeads(Playwright.browserContext);
		await Playwright.browserContext.addInitScript(WATCH_CSP);
	}

	_failed() {
		this.scenarioFailed = true;
	}

	/**
	 * A page opened with amOnPage is ready once the app has drawn its shell:
	 * the app starts after the load event, which is all amOnPage waits for
	 */
	async _afterStep(step: { name: string }) {
		if (step.name !== 'amOnPage') return;
		await this.helpers.Playwright.page
			.locator('header')
			.first()
			.waitFor({ state: 'attached', timeout: DRAW_MS });
	}

	/**
	 * A click in a context ('Connect Wallet', 'header'; an option in the
	 * listbox a picker opens) waits for the context to be drawn: Codecept looks
	 * it up once, and on a busy machine the click came first and failed. Past
	 * DRAW_MS the click runs and fails as it would have
	 */
	async _beforeStep(step: { name: string; args: unknown[] }) {
		const context = step.args[1];
		if (step.name !== 'click' || context === undefined || context === null) return;
		const { Playwright } = this.helpers;
		const deadline = Date.now() + DRAW_MS;
		while ((await Playwright._locate(context)).length === 0 && Date.now() < deadline) {
			await new Promise((resolve) => setTimeout(resolve, 100));
		}
	}

	/**
	 * A chain in the given state. Before a page opens, with no haveTestWallet,
	 * the page has nobody to connect. Later in a journey it is a change that
	 * lands while the person is on the page, as another account's transaction
	 * would, on top of the state the scenario began with: every read from then
	 * on sees it.
	 */
	async haveChainState(options: ChainState) {
		await this.addChainState(await this.overridesFor(options), failingFor(options));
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
		const failing = failingFor(options);
		if (Object.keys(overrides).length || failing) await this.addChainState(overrides, failing);
		await installTestWallet(context, address, { refuse: options.refuseTransactions });
		return address;
	}

	// One route per scenario: Playwright answers with the newest route only
	private async addChainState(overrides: Parameters<typeof overrideState>[1], failing?: Hex[]) {
		const nonces = failing ? { failing } : {};
		if (this.chain) this.chain.change(overrides, nonces);
		else {
			this.chain = await overrideState(this.helpers.Playwright.browserContext, overrides, nonces);
		}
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
		if (options.poolLiquidated !== undefined)
			parts.push(await poolLiquidated(options.poolLiquidated));
		if (options.collateralStashed && address) {
			const { branchId, amount } = options.collateralStashed;
			parts.push(collateralStashed(branchId, address, parseEther(amount)));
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

	/**
	 * A preview of a change (an UpdateBox row: the label, then the value
	 * before → after) reads `before` → `after`: waitForChange('Your Deposit',
	 * '0.00 BOLD', '800.00 BOLD'). A label that also heads a figure elsewhere on
	 * the page (a stat card) is read at its change row.
	 */
	async waitForChange(label: string, before: string | RegExp, after: string | RegExp, sec = 40) {
		// Any run of spaces matches one: an amount and its unit sit in elements of their own
		const escape = (s: string | RegExp) =>
			typeof s === 'string'
				? s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\s+/g, '\\s+')
				: s.source;
		const row = this.helpers.Playwright.page
			.getByText(label, { exact: true })
			.locator('..')
			.filter({ hasText: '→' })
			.first();
		await expect(row).toContainText(
			new RegExp(`${escape(before)}\\s*→\\s*to\\s*${escape(after)}`),
			{
				timeout: sec * 1000
			}
		);
	}

	/**
	 * The first number in the figure beside a label (found as waitForFigure
	 * finds it, or `inside` a card as grabFigure finds it) is `value`, give or
	 * take `within` of it (0.01: 1%), for a figure the test can work out only
	 * roughly: half a deposit after a liquidation
	 */
	async waitForFigureNear(
		label: string,
		value: number,
		{ within = 0.01, sec = 40, inside }: { within?: number; sec?: number; inside?: string } = {}
	) {
		const labelled = this._figureIn(label, inside);
		// How far the figure is from `value`, polled until it is close enough
		await expect
			.poll(
				async () => Math.abs(amountIn((await labelled.innerText()).replace(label, '')) - value),
				{
					timeout: sec * 1000,
					message: `${label} near ${value}`
				}
			)
			.toBeLessThanOrEqual(value * within);
	}

	/**
	 * The figure shown beside a label, found as waitForFigure finds it, without
	 * the label. With `inside`, the label is looked for only in the smallest
	 * part of the page that also shows that text exactly: a card's name, where
	 * every card has the label ('Your Deposit', 'rETH Stability Pool')
	 */
	async grabFigure(label: string, inside?: string): Promise<string> {
		return (await this._figureIn(label, inside).innerText()).replace(label, '').trim();
	}

	/** The label and its figure, on the page or in the part of it `inside` names */
	_figureIn(label: string, inside?: string) {
		const page = this.helpers.Playwright.page;
		const scope =
			inside === undefined
				? page
				: page
						.locator('*')
						.filter({ has: page.getByText(inside, { exact: true }) })
						.filter({ has: page.getByText(label, { exact: true }) })
						// Ancestors come first: the last is the smallest that holds both
						.last();
		return scope.getByText(label, { exact: true }).first().locator('..');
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

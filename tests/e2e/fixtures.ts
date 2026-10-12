// Shared pieces of the browser tests: the .env they run against, an EIP-6963
// test wallet, state overrides on the app's RPC calls, and the checks every
// page gets (no uncaught error, no CSP violation).

import { readFileSync } from 'fs';
import { test as base, expect, type BrowserContext, type Page } from '@playwright/test';

/** The PUBLIC_ variables the build was made with */
export const env: Record<string, string> = Object.fromEntries(
	readFileSync('.env', 'utf8')
		.split('\n')
		.filter((line) => /^PUBLIC_[A-Z0-9_]+=/.test(line))
		.map((line) => [line.slice(0, line.indexOf('=')), line.slice(line.indexOf('=') + 1).trim()])
);

export const RPC_URL = env.PUBLIC_CHAIN_RPC_URL!;

type Hex = `0x${string}`;
export type TypedData = {
	domain: Record<string, unknown>;
	types: Record<string, { name: string; type: string }[]>;
	primaryType: string;
	message: Record<string, unknown>;
};

/**
 * A wallet announced over EIP-6963 as "Test Wallet". Reads go to the RPC.
 * A transaction is recorded in window.__sent and answered with a hash that
 * never mines, so nothing is ever sent. With `signTypedData`, it answers
 * eth_signTypedData_v4 (recording the request in window.__signed); without,
 * it says it can't.
 */
export async function installTestWallet(
	context: BrowserContext,
	address: Hex,
	options: { signTypedData?: (typedData: TypedData) => Promise<Hex> } = {}
) {
	if (options.signTypedData) {
		const sign = options.signTypedData;
		await context.exposeBinding('__testWalletSign', (_source, json: string) =>
			sign(JSON.parse(json) as TypedData)
		);
	}
	await context.addInitScript(
		({ address, rpcUrl }) => {
			const w = window as unknown as Record<string, unknown> & {
				__sent: unknown[];
				__signed: unknown[];
				__testWalletSign?: (json: string) => Promise<string>;
			};
			w.__sent = [];
			w.__signed = [];
			// Like a wallet the site hasn't been approved by yet: no account
			// until the app asks for one, so it never connects on its own
			let approved = false;
			const listeners: Record<string, ((...args: unknown[]) => void)[]> = {};
			const provider = {
				async request({ method, params }: { method: string; params?: unknown[] }) {
					switch (method) {
						case 'eth_requestAccounts':
							approved = true;
							return [address];
						case 'eth_accounts':
							return approved ? [address] : [];
						case 'eth_chainId':
							return '0x1';
						case 'net_version':
							return '1';
						case 'wallet_switchEthereumChain':
						case 'wallet_addEthereumChain':
							return null;
						case 'wallet_requestPermissions':
						case 'wallet_getPermissions':
							return [{ parentCapability: 'eth_accounts' }];
						case 'wallet_getCapabilities':
							throw { code: 4200, message: 'Unsupported' };
						case 'eth_signTypedData_v4':
							if (!w.__testWalletSign) throw { code: 4200, message: 'Unsupported' };
							w.__signed.push(JSON.parse(params![1] as string));
							return w.__testWalletSign(params![1] as string);
						case 'eth_sendTransaction':
							w.__sent.push(params![0]);
							return `0x${'ab'.repeat(32)}`;
						default: {
							const res = await fetch(rpcUrl, {
								method: 'POST',
								headers: { 'content-type': 'application/json' },
								body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params })
							});
							const json = await res.json();
							if (json.error) throw json.error;
							return json.result;
						}
					}
				},
				on(event: string, callback: (...args: unknown[]) => void) {
					(listeners[event] ||= []).push(callback);
				},
				removeListener(event: string, callback: (...args: unknown[]) => void) {
					listeners[event] = (listeners[event] || []).filter((f) => f !== callback);
				}
			};
			const info = {
				uuid: '6f1c2a5e-0000-4000-8000-000000000001',
				name: 'Test Wallet',
				icon: 'data:image/svg+xml,%3Csvg xmlns=%22http://www.w3.org/2000/svg%22 width=%2232%22 height=%2232%22/%3E',
				rdns: 'test.wallet'
			};
			const announce = () =>
				window.dispatchEvent(
					new CustomEvent('eip6963:announceProvider', { detail: Object.freeze({ info, provider }) })
				);
			window.addEventListener('eip6963:requestProvider', announce);
			announce();
		},
		{ address, rpcUrl: RPC_URL }
	);
}

/** Connect through the wallet modal's "Test Wallet" entry, and close the modal */
export async function connect(page: Page) {
	await page
		.getByRole('button', { name: /connect wallet/i })
		.first()
		.click();
	// The wallet stack loads on Connect, and the modal fetches its list first
	await page.locator('wui-list-wallet[name="Test Wallet"]').first().click({ timeout: 45_000 });
	await page.locator('.wallet-button').waitFor({ timeout: 15_000 });
	const modalClosed = () =>
		page.waitForFunction(() => !document.querySelector('w3m-modal.open'), null, {
			timeout: 10_000
		});
	await modalClosed().catch(async () => {
		await page.keyboard.press('Escape');
		await modalClosed();
	});
}

/** What the test wallet was asked to send and to sign */
export const sent = (page: Page) =>
	page.evaluate(() => (window as unknown as { __sent: { to: string; data: Hex }[] }).__sent);
export const signed = (page: Page) =>
	page.evaluate(() => (window as unknown as { __signed: TypedData[] }).__signed);

/**
 * Every eth_call the page makes, the app's and the wallet's, gets these
 * state overrides (as eth_call's third parameter), and eth_getBalance
 * answers an overridden balance: the chain as it would be with them.
 */
export async function overrideState(
	context: BrowserContext,
	overrides: Record<Hex, { balance?: Hex; stateDiff?: Record<Hex, Hex> }>
) {
	const balances = Object.fromEntries(
		Object.entries(overrides)
			.filter(([, o]) => o.balance)
			.map(([address, o]) => [address.toLowerCase(), o.balance])
	);
	type Call = { id: unknown; method: string; params: unknown[] };
	// The app's reads fail over to WalletConnect's RPC when the .env one
	// refuses (it rate-limits bursts), so its calls get the overrides too
	await context.route(
		(url) => url.href.startsWith(RPC_URL) || url.hostname === 'rpc.walletconnect.org',
		async (route) => {
			const body = route.request().postDataJSON() as Call | Call[] | null;
			// Anything but a JSON-RPC request (a preflight, a GET) goes through
			if (!body || (!Array.isArray(body) && typeof body.method !== 'string')) {
				await route.continue();
				return;
			}
			const calls = Array.isArray(body) ? body : [body];
			const answered = calls.map((call) =>
				call.method === 'eth_getBalance' &&
				balances[String(call.params[0]).toLowerCase()] !== undefined
					? { jsonrpc: '2.0', id: call.id, result: balances[String(call.params[0]).toLowerCase()] }
					: null
			);
			if (answered.every((a) => a !== null)) {
				await route.fulfill({ json: Array.isArray(body) ? answered : answered[0] });
				return;
			}
			const add = (call: Call) =>
				call.method === 'eth_call'
					? {
							...call,
							params: [
								call.params[0],
								call.params[1] ?? 'latest',
								{ ...((call.params[2] as object) ?? {}), ...overrides }
							]
						}
					: call;
			const response = await route.fetch({
				postData: JSON.stringify(Array.isArray(body) ? body.map(add) : add(body))
			});
			await route.fulfill({ response });
		}
	);
}

/**
 * The page fixture, with what it must not do: throw uncaught or break the
 * CSP. Both are checked when the test ends.
 */
export const test = base.extend<{ watched: Page }>({
	watched: async ({ page }, use) => {
		const errors: string[] = [];
		page.on('pageerror', (error) => errors.push(error.message.slice(0, 200)));
		await page.addInitScript(() => {
			const w = window as unknown as { __csp: string[] };
			w.__csp = [];
			document.addEventListener('securitypolicyviolation', (e) =>
				w.__csp.push(`${e.violatedDirective} ${e.blockedURI}`)
			);
		});
		await use(page);
		const csp = await page
			.evaluate(() => (window as unknown as { __csp?: string[] }).__csp ?? [])
			.catch(() => []);
		expect(csp, 'CSP violations').toEqual([]);
		expect(errors, 'uncaught errors').toEqual([]);
		await page.context().unrouteAll({ behavior: 'ignoreErrors' });
	}
});

export { expect };

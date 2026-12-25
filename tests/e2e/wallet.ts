// The test wallet and the chain it sees, apart from Playwright's test runner
// so both tiers can use them (tests/e2e and tests/codecept): the .env the
// build was made with, an EIP-6963 wallet, and state overrides on the app's
// RPC calls. They take a Playwright page or context, which CodeceptJS's
// Playwright helper hands out too (I.usePlaywrightTo).

import { readFileSync } from 'fs';
import type { BrowserContext, Page } from '@playwright/test';
import { encodeAbiParameters, keccak256 } from 'viem';

/**
 * The chain under test: mainnet (build/, from .env), or Sepolia (`E2E_CHAIN=sepolia`:
 * build-sepolia/, from .env.sepolia, which tests/sepolia/env.ts writes)
 */
export const CHAIN = process.env.E2E_CHAIN === 'sepolia' ? 'sepolia' : 'mainnet';

/** The PUBLIC_ variables the build under test was made with */
export const env: Record<string, string> = Object.fromEntries(
	readFileSync(CHAIN === 'sepolia' ? '.env.sepolia' : '.env', 'utf8')
		.split('\n')
		.filter((line) => /^PUBLIC_[A-Z0-9_]+=/.test(line))
		.map((line) => [line.slice(0, line.indexOf('=')), line.slice(line.indexOf('=') + 1).trim()])
);

export const RPC_URL = env.PUBLIC_CHAIN_RPC_URL!;

type Hex = `0x${string}`;

// What the pages of a context are told of the chain's head over the RPC's
// socket: every head it pushes, until the chain is held still
interface Heads {
	/** The highest head passed on to a page */
	last: bigint;
	/** No head is passed on from now */
	stop: () => void;
	/** `head` is pushed to every subscription a page has, and to each it takes from now */
	hold: (head: object) => void;
}
const headsOf = new WeakMap<BrowserContext, Heads>();

/**
 * Passes the heads the RPC's socket pushes on to the pages of `context`,
 * until the chain is held still (overrideState): from then on a page is
 * pushed the block it is held at, and no other. The app reads every call at
 * the head it last learnt, and has Multicall3 confirm the block each request
 * was answered at (../web3state-svelte/src/chain.ts), so a chain whose calls hold
 * still while its heads move on is one the app refuses to believe. Called
 * as a context starts, before a page opens the socket; with no
 * PUBLIC_CHAIN_WS_URL the app opens none.
 */
export async function passHeads(context: BrowserContext): Promise<void> {
	const url = env.PUBLIC_CHAIN_WS_URL;
	if (!url) return;
	let stopped = false;
	let held: object | null = null;
	const pushes: ((head: object) => void)[] = [];
	const heads: Heads = {
		last: 0n,
		stop: () => {
			stopped = true;
		},
		hold: (head) => {
			held = head;
			for (const push of pushes) push(head);
		}
	};
	headsOf.set(context, heads);
	type Said = {
		id?: unknown;
		method?: string;
		result?: unknown;
		params?: { result?: { number?: Hex } };
	};
	const read = (message: unknown): Said => {
		try {
			return JSON.parse(String(message)) as Said;
		} catch {
			return {};
		}
	};
	await context.routeWebSocket(url, (socket) => {
		const server = socket.connectToServer();
		// The requests for a subscription the server has not answered yet
		const subscribing = new Set<unknown>();
		socket.onMessage((message) => {
			const asked = read(message);
			if (asked.method === 'eth_subscribe') subscribing.add(asked.id);
			server.send(message);
		});
		server.onMessage((message) => {
			const said = read(message);
			if (said.method === 'eth_subscription') {
				if (stopped) return;
				const number = said.params?.result?.number;
				if (number && BigInt(number) > heads.last) heads.last = BigInt(number);
			}
			socket.send(message);
			if (subscribing.delete(said.id) && typeof said.result === 'string') {
				const subscription = said.result;
				const push = (head: object) => {
					try {
						socket.send(
							JSON.stringify({
								jsonrpc: '2.0',
								method: 'eth_subscription',
								params: { subscription, result: head }
							})
						);
					} catch {
						// The page closed that socket
					}
				};
				pushes.push(push);
				if (held) push(held);
			}
		});
	});
}
export type TypedData = {
	domain: Record<string, unknown>;
	types: Record<string, { name: string; type: string }[]>;
	primaryType: string;
	message: Record<string, unknown>;
};

/**
 * A wallet announced over EIP-6963 as "Test Wallet", on the chain under test.
 * Reads go to the RPC.
 * A transaction is recorded in window.__sent and answered with a hash that
 * never mines, so nothing is ever sent. With `signTypedData`, it answers
 * eth_signTypedData_v4 (recording the request in window.__signed); without,
 * it says it can't. With `refuse`, it refuses that many transactions first,
 * as a person pressing Reject would (code 4001), and records each in
 * window.__refused; the count starts again on a full page load.
 */
export async function installTestWallet(
	context: BrowserContext,
	address: Hex,
	options: { signTypedData?: (typedData: TypedData) => Promise<Hex>; refuse?: number } = {}
) {
	// Under tsx (CodeceptJS), esbuild wraps named functions in __name(...), and
	// the script below runs in the page, where that helper doesn't exist. Under
	// Playwright's own transform nothing calls it.
	await context.addInitScript('window.__name = (fn) => fn');
	if (options.signTypedData) {
		const sign = options.signTypedData;
		await context.exposeBinding('__testWalletSign', (_source, json: string) =>
			sign(JSON.parse(json) as TypedData)
		);
	}
	await context.addInitScript(
		({ address, rpcUrl, refuse, chainId }) => {
			const w = window as unknown as Record<string, unknown> & {
				__sent: unknown[];
				__signed: unknown[];
				__refused: unknown[];
				__testWalletSign?: (json: string) => Promise<string>;
			};
			w.__sent = [];
			w.__signed = [];
			w.__refused = [];
			let refusals = refuse;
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
							return `0x${chainId.toString(16)}`;
						case 'net_version':
							return String(chainId);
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
							if (refusals > 0) {
								refusals--;
								w.__refused.push(params![0]);
								throw { code: 4001, message: 'User rejected the request.' };
							}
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
		{ address, rpcUrl: RPC_URL, refuse: options.refuse ?? 0, chainId: Number(env.PUBLIC_CHAIN_ID) }
	);
}

/** Connect through the wallet modal's "Test Wallet" entry, and close the modal */
export async function connect(page: Page) {
	await page
		.getByRole('button', { name: /connect wallet/i })
		.first()
		.click();
	await chooseTestWallet(page);
}

/** The modal's half of connect, for a person who pressed a Connect button of their own choosing */
export async function chooseTestWallet(page: Page) {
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
/** What the test wallet refused to send (installTestWallet's `refuse`) */
export const refused = (page: Page) =>
	page.evaluate(() => (window as unknown as { __refused: { to: string; data: Hex }[] }).__refused);

/**
 * Per account: transactions sent and not mined, and ones mined beyond the
 * chain's. And the contracts whose reads fail: an eth_call to one, or naming
 * one in its data (a multicall), is answered with an error
 */
type Nonces = { waiting?: Record<Hex, number>; mined?: Record<Hex, number>; failing?: Hex[] };

/**
 * Every eth_call the page makes, the app's and the wallet's, gets these
 * state overrides (as eth_call's third parameter) and reads the block that
 * was latest when they were installed, as an eth_getCode does, and
 * eth_getBalance answers an overridden balance: the chain as it would be with them, holding still. The
 * `change` it returns adds more from then on, as another account's
 * transaction landing while the page is open would; call overrideState
 * itself once per context, since only the newest route answers.
 * `waiting` is how many transactions an account has sent that aren't mined
 * yet: its `pending` nonce is its mined one plus that many. `mined` is how
 * many the chain has mined for it beyond what it really has: both nonces go
 * up by that many. The change sets each anew; their landing is `waiting: {}`
 * with `mined` raised by as many, as the chain shows it. `failing` is a list
 * of contracts whose reads fail, as if the RPC refused them, until a change
 * sets another (`failing: []` lifts it).
 */
export async function overrideState(
	context: BrowserContext,
	initial: Record<Hex, { balance?: Hex; stateDiff?: Record<Hex, Hex> }>,
	options: Nonces = {}
) {
	let overrides = mergeOverrides(initial);
	let balances = balancesOf(overrides);
	let waiting = lowerKeys(options.waiting ?? {});
	let mined = lowerKeys(options.mined ?? {});
	let failing = (options.failing ?? []).map((a) => a.toLowerCase().slice(2));
	// The chain holds still from here: every eth_call reads the block that
	// was latest now. A leverage quote pads its swap by 0.05%,
	// less than ETH can move between two blocks, so a quote and the simulation
	// of the open built from it must see the same pools, or a journey fails
	// for the market's sake. A change the journey makes lands through change()
	// The head holds still with them: the app is told that block is the
	// latest, over the socket and when it asks, so the block it names is the
	// one its calls are answered at. No head newer than it reaches the page:
	// the socket goes quiet first, and the block is no earlier than any head
	// the page was pushed (the socket runs ahead of the HTTP endpoint)
	const heads = headsOf.get(context);
	heads?.stop();
	let head = await heldBlock(heads?.last ?? 0n);
	const pinned = head.number;
	let changes = 0;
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
			// An account's nonces as the page is to see them: the mined one,
			// read for real, with `mined` on top of both and `waiting` on top
			// of the pending one
			const bumpFor = (call: Call) => {
				if (call.method !== 'eth_getTransactionCount') return 0;
				const account = String(call.params[0]).toLowerCase();
				const landed = mined[account] ?? 0;
				// The app counts those mined at the block its reads are made at
				return call.params[1] === 'pending' ? landed + (waiting[account] ?? 0) : landed;
			};
			const bumps = new Map(
				calls.flatMap((call) => {
					const n = bumpFor(call);
					return n ? [[call.id, n] as const] : [];
				})
			);
			const fails = (call: Call) => {
				if (call.method !== 'eth_call' || failing.length === 0) return false;
				const { to, data, input } = call.params[0] as {
					to?: string;
					data?: string;
					input?: string;
				};
				const text = `${to ?? ''}${data ?? input ?? ''}`.toLowerCase();
				return failing.some((address) => text.includes(address));
			};
			const answered = calls.map((call) =>
				fails(call)
					? { jsonrpc: '2.0', id: call.id, error: { code: -32603, message: 'test: read refused' } }
					: call.method === 'eth_getBalance' &&
						  balances[String(call.params[0]).toLowerCase()] !== undefined
						? {
								jsonrpc: '2.0',
								id: call.id,
								result: balances[String(call.params[0]).toLowerCase()]
							}
						: call.method === 'eth_getBlockByNumber' && call.params[0] === 'latest'
							? { jsonrpc: '2.0', id: call.id, result: head }
							: null
			);
			// Only what isn't answered here goes to the RPC: in a batch, a refused
			// read beside others must still fail
			const forwarded = calls.filter((_, i) => answered[i] === null);
			if (forwarded.length === 0) {
				await route.fulfill({ json: Array.isArray(body) ? answered : answered[0] });
				return;
			}
			// Whichever block it names: the app names the head it last learnt
			// (../web3state-svelte/src/position.ts), which moves on while the chain
			// here holds still
			const add = (call: Call) => {
				if (call.method === 'eth_call')
					return {
						...call,
						params: [
							call.params[0],
							pinned,
							{ ...((call.params[2] as object) ?? {}), ...overrides }
						]
					};
				// The code at an address, which the app reads at the block it
				// names by its hash (whether an account signs with its own key,
				// whether a staking proxy is deployed): the head it was told has
				// a hash no node knows, so asked as it is every flow failed as it
				// was built (2026-12-24)
				if (call.method === 'eth_getCode') return { ...call, params: [call.params[0], pinned] };
				// What an account really has waiting is the mempool's to say
				const counts =
					call.method === 'eth_getTransactionCount' &&
					(call.params[1] !== 'pending' || bumps.has(call.id));
				return counts ? { ...call, params: [call.params[0], pinned] } : call;
			};
			const response = await route.fetch({
				postData: JSON.stringify(Array.isArray(body) ? forwarded.map(add) : add(body))
			});
			if (bumps.size === 0 && forwarded.length === calls.length) {
				await route.fulfill({ response });
				return;
			}
			type Answer = { id: unknown; result?: Hex };
			const json = (await response.json()) as Answer | Answer[];
			const bump = (answer: Answer): Answer => {
				const n = bumps.get(answer.id);
				return n && answer.result
					? { ...answer, result: `0x${(BigInt(answer.result) + BigInt(n)).toString(16)}` }
					: answer;
			};
			const fetched = new Map((Array.isArray(json) ? json : [json]).map((a) => [a.id, bump(a)]));
			const merged = calls.map((call, i) => answered[i] ?? fetched.get(call.id));
			await route.fulfill({ response, json: Array.isArray(body) ? merged : merged[0] });
		}
	);
	// What the overrides make of the chain lands in a block, as a transaction
	// does, and the app reads again only for a new block
	// (../web3state-svelte/src/blockClock.ts): it is told of another block at the
	// number held, which it takes for the chain reorganised there, so a page
	// that read the block before (overrides installed mid-journey) reads again.
	// Pushed, where the page has the socket open, and answered when it asks
	// for the latest. Its calls are answered at the block held whatever they
	// name, and Multicall3 says the same number
	const land = () => {
		head = {
			...head,
			hash: `${head.hash.slice(0, -8)}${(++changes).toString(16).padStart(8, '0')}` as Hex
		};
		heads?.hold(head);
	};
	land();
	return {
		change(more: StateOverrides, options: Nonces = {}) {
			overrides = mergeOverrides(overrides, more);
			balances = balancesOf(overrides);
			if (options.waiting) waiting = lowerKeys(options.waiting);
			if (options.mined) mined = lowerKeys(options.mined);
			if (options.failing) failing = options.failing.map((a) => a.toLowerCase().slice(2));
			land();
		}
	};
}

function lowerKeys<T>(record: Record<string, T>): Record<string, T> {
	return Object.fromEntries(
		Object.entries(record).map(([key, value]) => [key.toLowerCase(), value])
	);
}

type StateOverrides = Parameters<typeof overrideState>[1];

/**
 * The block the chain is held still at: the RPC's latest, or `atLeast` when
 * that is later (a head the socket pushed before the HTTP endpoint had it),
 * as the RPC answers for it, waited for until it does
 */
async function heldBlock(atLeast: bigint): Promise<{ number: Hex; hash: Hex }> {
	const latest = BigInt(await rpc<Hex>('eth_blockNumber', []));
	const number: Hex = `0x${(latest > atLeast ? latest : atLeast).toString(16)}`;
	for (let asked = 0; ; asked++) {
		const block = await rpc<{ number: Hex; hash: Hex } | null>('eth_getBlockByNumber', [
			number,
			false
		]);
		if (block) return block;
		if (asked === 20) throw new Error(`The RPC never had block ${number}`);
		await new Promise((resolve) => setTimeout(resolve, 250));
	}
}

function balancesOf(overrides: StateOverrides) {
	return Object.fromEntries(
		Object.entries(overrides)
			.filter(([, o]) => o.balance)
			.map(([address, o]) => [address.toLowerCase(), o.balance])
	);
}

const pad32 = (n: bigint): Hex => `0x${n.toString(16).padStart(64, '0')}`;

// ActivePool's storage starts with collBalance (slot 0), then aggRecordedDebt
// (slot 1), both checked live: getCollBalance() follows an override of slot 0
// (2026-11-27), and overriding slot 1 gave getEntireBranchDebt = 1e30 on branch 0
const COLL_BALANCE_SLOT = pad32(0n);
const RECORDED_DEBT_SLOT = pad32(1n);

function activePool(branchId: 0 | 1 | 2): Hex {
	return env[`PUBLIC_COLL_${branchId}_CONTRACT_ACTIVE_POOL`]!.toLowerCase() as Hex;
}

/** A branch (0 ETH, 1 wstETH, 2 rETH) far under its critical ratio, in Safety Mode: its ActivePool owes 1e30 BOLD */
export function branchUnderCcr(branchId: 0 | 1 | 2): StateOverrides {
	return { [activePool(branchId)]: { stateDiff: { [RECORDED_DEBT_SLOT]: pad32(10n ** 30n) } } };
}

/**
 * A branch far above its critical ratio, whatever the chain says today: its
 * ActivePool holds 1,000,000 of its collateral. For a test of a form rather
 * than of Safety Mode, which mainnet's ETH branch has been in (147.6% under its
 * 150% on 2026-11-27), and which refuses an open that doesn't restore the ratio.
 */
export function branchAboveCcr(branchId: 0 | 1 | 2): StateOverrides {
	return { [activePool(branchId)]: { stateDiff: { [COLL_BALANCE_SLOT]: pad32(10n ** 24n) } } };
}

// The Curve pool every branch's leverage zapper swaps BOLD through, for USDC
// (HybridCurveUniV3Exchange.curvePool(), the same on all three branches: on
// mainnet on 2026-11-27, on Sepolia on 2026-11-29), and the decimals of its
// USDC. On both its stored balances are slots 2 (BOLD, coin 0) and 3 (USDC,
// coin 1), found live by overriding each slot and reading get_balances() back
const BOLD_USDC_CURVE_POOL = {
	mainnet: { pool: '0xefc6516323fbd28e80b85a497b65a86243a54b3e', usdcDecimals: 6n },
	sepolia: { pool: '0xb6da5db7a1f97a02cde4647810888897bc79b7d1', usdcDecimals: 18n }
} as const satisfies Record<typeof CHAIN, { pool: Hex; usdcDecimals: bigint }>;

/**
 * BOLD under its peg where the zappers swap it: the Curve pool holds 60M BOLD
 * against 10M USDC, so 1000 BOLD buys 980 USDC on mainnet (live it bought
 * 1003.6 on 2026-11-27) and 944.7 on Sepolia (999.6 live on 2026-11-29). The
 * balances are set, not scaled, so the price doesn't follow the live pool's.
 * A leverage quote taken before this is too optimistic by far more than its
 * 0.05% slippage, and its swap returns too little.
 */
export function boldUnderPeg(): StateOverrides {
	const { pool, usdcDecimals } = BOLD_USDC_CURVE_POOL[CHAIN];
	return {
		[pool]: {
			stateDiff: {
				[pad32(2n)]: pad32(60n * 10n ** 24n),
				[pad32(3n)]: pad32(10n * 10n ** (6n + usdcDecimals))
			}
		}
	};
}

// Where each collateral token keeps its balances and allowances, as the slots
// of two Solidity mappings, checked live by overriding each slot and reading
// balanceOf and allowance back. On mainnet (2026-11-27) wstETH is
// OpenZeppelin's ERC20 from slot 0, and rETH's ERC20 starts at slot 1, after
// RocketBase's version and rocketStorage. Sepolia's are faucet tokens, both
// from slot 0 (2026-11-29)
const TOKEN_SLOTS = {
	mainnet: { 1: { balances: 0n, allowances: 1n }, 2: { balances: 1n, allowances: 2n } },
	sepolia: { 1: { balances: 0n, allowances: 1n }, 2: { balances: 0n, allowances: 1n } }
} as const;

/**
 * The storage slot of `mapping[key]` for a mapping declared at `slot`. The key
 * is lowercased: viem refuses a mixed-case address whose checksum is wrong
 */
const mappingSlot = (key: Hex, slot: bigint | Hex): Hex => {
	const address = key.toLowerCase() as Hex;
	return typeof slot === 'bigint'
		? keccak256(encodeAbiParameters([{ type: 'address' }, { type: 'uint256' }], [address, slot]))
		: keccak256(encodeAbiParameters([{ type: 'address' }, { type: 'bytes32' }], [address, slot]));
};

/**
 * `owner` holds `balance` of a branch's collateral token (1 wstETH, 2 rETH),
 * and the branch's zapper, which opens its loans, may spend `approved` of it
 */
export function collateralHeld(
	branchId: 1 | 2,
	owner: Hex,
	balance: bigint,
	approved = 0n
): StateOverrides {
	const token = env[`PUBLIC_COLL_${branchId}_CONTRACT_COLL_TOKEN`]!.toLowerCase() as Hex;
	const zapper = env[`PUBLIC_COLL_${branchId}_CONTRACT_LEVERAGE_ZAPPER`]!.toLowerCase() as Hex;
	const { balances, allowances } = TOKEN_SLOTS[CHAIN][branchId];
	const stateDiff: Record<Hex, Hex> = { [mappingSlot(owner, balances)]: pad32(balance) };
	if (approved) stateDiff[mappingSlot(zapper, mappingSlot(owner, allowances))] = pad32(approved);
	return { [token]: { stateDiff } };
}

// BOLD keeps balances at slot 1 and allowances at slot 2 (OpenZeppelin's ERC20
// after Liquity's Ownable), checked live on 2026-11-28 as the collateral slots
// were, on mainnet and on Sepolia
const BOLD_SLOTS = { balances: 1n, allowances: 2n } as const;

/** `owner` holds `balance` BOLD, and `spender` may already spend `approved` of it */
export function boldHeld(
	owner: Hex,
	balance: bigint,
	approved?: { spender: Hex; amount: bigint }
): StateOverrides {
	const token = env.PUBLIC_CONTRACT_BOLD_TOKEN!.toLowerCase() as Hex;
	const stateDiff: Record<Hex, Hex> = { [mappingSlot(owner, BOLD_SLOTS.balances)]: pad32(balance) };
	if (approved) {
		stateDiff[mappingSlot(approved.spender, mappingSlot(owner, BOLD_SLOTS.allowances))] = pad32(
			approved.amount
		);
	}
	return { [token]: { stateDiff } };
}

// TroveManager keeps `Troves` (trove id to its struct) at slot 11, and the
// struct's fourth slot packs status (8 bits), arrayIndex, lastDebtUpdateTime
// and lastInterestRateAdjTime (64 bits each, the last from bit 136). Checked
// live on 2026-11-28 by reading Troves(id) back through an override of it
const TROVES_SLOT = 11n;
const RATE_ADJ_TIME_SHIFT = 136n;
const UINT64 = (1n << 64n) - 1n;

/**
 * A loan's rate last changed `secondsAgo` before the latest block, its other
 * fields as the chain has them: inside 7 days, changing it again early pays a
 * fee. Real loans drift out of that window in days, and this holds one in it
 */
export async function rateChangedAgo(
	branchId: 0 | 1 | 2,
	troveId: bigint,
	secondsAgo: bigint
): Promise<StateOverrides> {
	const troveManager = env[`PUBLIC_COLL_${branchId}_CONTRACT_TROVE_MANAGER`]!.toLowerCase() as Hex;
	const struct = BigInt(
		keccak256(
			encodeAbiParameters([{ type: 'uint256' }, { type: 'uint256' }], [troveId, TROVES_SLOT])
		)
	);
	const slot = pad32(struct + 3n);
	const [packed, block] = await Promise.all([
		rpc<Hex>('eth_getStorageAt', [troveManager, slot, 'latest']),
		rpc<{ timestamp: Hex }>('eth_getBlockByNumber', ['latest', false])
	]);
	const changedAt = BigInt(block.timestamp) - secondsAgo;
	const mask = UINT64 << RATE_ADJ_TIME_SHIFT;
	const value = (BigInt(packed) & ~mask) | (changedAt << RATE_ADJ_TIME_SHIFT);
	return { [troveManager]: { stateDiff: { [slot]: pad32(value) } } };
}

// StabilityPool's storage, after LiquityBase's activePool, defaultPool and
// priceFeed (0 to 2): collBalance, totalBoldDeposits, yieldGainsOwed,
// yieldGainsPending (3 to 6), then `deposits` (7), `depositSnapshots` (8),
// `stashedColl` (9), P (10), currentScale (11) and `scaleToS` (12). Checked on
// mainnet and on Sepolia on 2026-11-28 by overriding each and reading its getter back
const SP_SLOTS = {
	deposits: 7n,
	stashedColl: 9n,
	P: 10n,
	currentScale: 11n,
	scaleToS: 12n
} as const;

/** A branch's stability pool */
export function stabilityPool(branchId: 0 | 1 | 2): Hex {
	return env[`PUBLIC_COLL_${branchId}_CONTRACT_STABILITY_POOL`]!.toLowerCase() as Hex;
}

/**
 * A liquidation lands in a branch's stability pool: every deposit in it is
 * halved (P halves), and the depositors gain collateral (S rises by P / 5000,
 * 1/5,000 of a token per BOLD deposited). The rest of the pool is as the
 * latest block has it
 */
export async function poolLiquidated(branchId: 0 | 1 | 2): Promise<StateOverrides> {
	const pool = stabilityPool(branchId);
	const [P, scale] = await Promise.all([
		storageAt(pool, pad32(SP_SLOTS.P)),
		storageAt(pool, pad32(SP_SLOTS.currentScale))
	]);
	const sumSlot = keccak256(
		encodeAbiParameters([{ type: 'uint256' }, { type: 'uint256' }], [scale, SP_SLOTS.scaleToS])
	);
	const S = await storageAt(pool, sumSlot);
	return {
		[pool]: { stateDiff: { [pad32(SP_SLOTS.P)]: pad32(P / 2n), [sumSlot]: pad32(S + P / 5000n) } }
	};
}

/**
 * `owner` withdrew all it had in a branch's pool and left `amount` of the
 * collateral it gained stashed there: its recorded deposit is 0, so only
 * claimAllCollGains pays the collateral out. The pool must hold that much
 */
export function collateralStashed(branchId: 0 | 1 | 2, owner: Hex, amount: bigint): StateOverrides {
	return {
		[stabilityPool(branchId)]: {
			stateDiff: {
				[mappingSlot(owner, SP_SLOTS.deposits)]: pad32(0n),
				[mappingSlot(owner, SP_SLOTS.stashedColl)]: pad32(amount)
			}
		}
	};
}

async function storageAt(address: Hex, slot: Hex): Promise<bigint> {
	return BigInt(await rpc<Hex>('eth_getStorageAt', [address, slot, 'latest']));
}

async function rpc<T>(method: string, params: unknown[]): Promise<T> {
	const res = await fetch(RPC_URL, {
		method: 'POST',
		headers: { 'content-type': 'application/json' },
		body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params })
	});
	const json = (await res.json()) as { result?: T; error?: { message: string } };
	if (json.error || json.result === undefined) throw new Error(`${method}: ${json.error?.message}`);
	return json.result;
}

// The vault every zapper flash-loans the collateral from (a private constant of
// their BalancerFlashLoan), which lends what it holds of a token and no more:
// the same address on Sepolia, where it held 1,000,000 of each collateral on
// 2026-11-29
const BALANCER_VAULT: Hex = '0xba12222222228d8ba445958a75a0704d566bf2c8';

/**
 * Balancer's vault holds `amount` of a branch's collateral (1 wstETH, 2 rETH),
 * the most a zapper can flash-loan of it: more reverts with BAL#528. Mainnet's
 * vault held 2.16 rETH on 2026-11-27
 */
export function balancerHolds(branchId: 1 | 2, amount: bigint): StateOverrides {
	return collateralHeld(branchId, BALANCER_VAULT, amount);
}

/** Several overrides as one, the slots of a contract named twice put together */
export function mergeOverrides(...parts: StateOverrides[]): StateOverrides {
	const merged: StateOverrides = {};
	for (const part of parts) {
		for (const [address, override] of Object.entries(part) as [Hex, StateOverrides[Hex]][]) {
			const key = address.toLowerCase() as Hex;
			const before = merged[key];
			merged[key] = {
				...before,
				...override,
				...((before?.stateDiff || override.stateDiff) && {
					stateDiff: { ...before?.stateDiff, ...override.stateDiff }
				})
			};
		}
	}
	return merged;
}

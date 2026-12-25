import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { succeeded } from 'web3state-svelte/testing/stand-ins';
import {
	UnsupportedProviderMethodError,
	UserRejectedRequestError,
	recoverTypedDataAddress,
	serializeSignature,
	type Hex
} from 'viem';
import { privateKeyToAccount } from 'viem/accounts';

/**
 * LQTY permits: the typed data a wallet signs, and what's done with its
 * answer. A plain wallet's signature must recover to the owner under the
 * domain LQTY hashes ({LQTY, "1", chain, token}, checked live); a smart
 * wallet's never can, since LQTY's permit uses ecrecover.
 */

const KEY = '0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d';
const owner = privateKeyToAccount(KEY);
const LQTY = '0x6DEA81C8171D0bA574754EF6F8b412F2Ed88c54D' as const;
const PROXY = '0xe9c00B7a33c7C656317EEd7AFb924CC8f303eA5c' as const;
const BLOCK_TIME = 1_760_000_000n;
const NONCE = 3n;
const VALUE = 1234n * 10n ** 18n;
// The head the layer reads at
const HEAD = {
	number: 1n,
	hash: '0x0000000000000000000000000000000000000000000000000000000000000001'
} as const;

const wagmi = vi.hoisted(() => ({
	getBlock: vi.fn(),
	readContracts: vi.fn(),
	signTypedData: vi.fn(),
	// The chain's time, as the app's reader of it says it (`readBlockTime`):
	// the permit's deadline is counted from it
	blockTime: vi.fn()
}));
// The signature is the wallet's, asked through wagmi; the token's name and the
// owner's nonce are read by the layer, through viem's actions
vi.mock('@wagmi/core', () => ({ signTypedData: wagmi.signTypedData }));
vi.mock('viem/actions', async (importOriginal) => ({
	...(await importOriginal<typeof import('viem/actions')>()),
	getBlock: wagmi.getBlock,
	multicall: wagmi.readContracts
}));
vi.mock('#lib/internals/web3/index.js', () => ({
	wagmiConfig: { id: 'read' },
	CHAIN_CONFIG: { id: 1 },
	readBlockTime: wagmi.blockTime
}));
vi.mock('#lib/internals/web3/wallet/walletStack.js', () => ({
	loadedWalletConfig: () => ({ id: 'wallet' })
}));

const { permitTypedData, PERMIT_LIFETIME, MAX_BLOCK_LEAD } =
	await import('#lib/internals/recipes/permit.js');
// Loaded afresh for each test: the module remembers the wallets that couldn't sign
type Permit = typeof import('#lib/internals/recipes/permit.js');
let signPermit: Permit['signPermit'];
let walletSignsPermits: Permit['walletSignsPermits'];

const sign = () =>
	signPermit({ account: owner.address, token: LQTY, spender: PROXY, value: VALUE });

// The wallet's answer: the key's own signature, re-encoded as `encode` says
function walletSigns(encode: (signature: Hex) => Hex = (s) => s) {
	wagmi.signTypedData.mockImplementation(async (_config, { account: _account, ...typedData }) =>
		encode(await owner.signTypedData(typedData))
	);
}

// This device's clock reads the block's time, unless a test moves it
beforeEach(async () => {
	vi.useFakeTimers({ toFake: ['Date'] });
	vi.setSystemTime(Number(BLOCK_TIME) * 1000);
	vi.resetModules();
	({ signPermit, walletSignsPermits } = await import('#lib/internals/recipes/permit.js'));
	wagmi.getBlock.mockReset().mockResolvedValue(HEAD);
	wagmi.blockTime.mockReset().mockResolvedValue(BLOCK_TIME);
	wagmi.readContracts.mockReset().mockResolvedValue(succeeded(['LQTY', NONCE]));
	wagmi.signTypedData.mockReset();
	walletSigns();
});

afterEach(() => {
	vi.useRealTimers();
});

describe('signPermit', () => {
	// The RPC reports the block, so a hostile one could name any time and have
	// the deadline built from it
	describe('the deadline', () => {
		const deadlineFor = async (blockTimestamp: bigint) => {
			wagmi.blockTime.mockResolvedValue(blockTimestamp);
			return (await sign()).deadline;
		};

		it('is a day after the device clock when the block is a year ahead of it', async () => {
			const yearAhead = BLOCK_TIME + 365n * 86_400n;

			expect(await deadlineFor(yearAhead)).toBe(BLOCK_TIME + PERMIT_LIFETIME);
			expect(wagmi.signTypedData.mock.calls[0]![1].message.deadline).toBe(
				BLOCK_TIME + PERMIT_LIFETIME
			);
		});

		it('follows the block while it is within ten minutes ahead of the clock', async () => {
			expect(await deadlineFor(BLOCK_TIME + MAX_BLOCK_LEAD)).toBe(
				BLOCK_TIME + MAX_BLOCK_LEAD + PERMIT_LIFETIME
			);
		});

		it('follows the device clock from one second past that', async () => {
			expect(await deadlineFor(BLOCK_TIME + MAX_BLOCK_LEAD + 1n)).toBe(
				BLOCK_TIME + PERMIT_LIFETIME
			);
		});

		it('follows a block behind the clock, as before', async () => {
			expect(await deadlineFor(BLOCK_TIME - 5n)).toBe(BLOCK_TIME - 5n + PERMIT_LIFETIME);
		});
	});

	it("signs a permit that recovers to the owner, under LQTY's domain, for a day", async () => {
		const permit = await sign();

		const [config, request] = wagmi.signTypedData.mock.calls[0]!;
		expect(config).toEqual({ id: 'wallet' });
		expect(request.account).toBe(owner.address);
		expect(request.domain).toEqual({
			name: 'LQTY',
			version: '1',
			chainId: 1,
			verifyingContract: LQTY
		});
		expect(request.message).toEqual({
			owner: owner.address,
			spender: PROXY,
			value: VALUE,
			nonce: NONCE,
			deadline: BLOCK_TIME + PERMIT_LIFETIME
		});
		expect(PERMIT_LIFETIME).toBe(86_400n);
		expect(permit.deadline).toBe(BLOCK_TIME + PERMIT_LIFETIME);

		// What LQTY checks: these v, r, s over the same fields recover the owner
		const recovered = await recoverTypedDataAddress({
			...permitTypedData({
				token: LQTY,
				name: 'LQTY',
				owner: owner.address,
				spender: PROXY,
				value: VALUE,
				nonce: NONCE,
				deadline: permit.deadline
			}),
			signature: serializeSignature({ r: permit.r, s: permit.s, v: BigInt(permit.v) })
		});
		expect(recovered).toBe(owner.address);
		expect([27, 28]).toContain(permit.v);
	});

	it('reads the name and nonce from the token, for the owner', async () => {
		await sign();

		const [, { contracts }] = wagmi.readContracts.mock.calls[0]!;
		expect(
			contracts.map((c: { functionName: string; args?: unknown[] }) => [c.functionName, c.args])
		).toEqual([
			['name', undefined],
			['nonces', [owner.address]]
		]);
		expect(contracts.every((c: { address: string }) => c.address === LQTY)).toBe(true);
	});

	// Ledger and some others end the signature with 0 or 1; ecrecover only
	// takes 27 or 28
	it('turns a 0/1 recovery byte into the 27/28 ecrecover takes', async () => {
		let original: Hex = '0x';
		walletSigns((s) => {
			original = s;
			return `${s.slice(0, -2)}0${parseInt(s.slice(-2), 16) - 27}` as Hex;
		});

		const permit = await sign();
		expect(original.endsWith('1b') || original.endsWith('1c')).toBe(true);
		expect(permit.v).toBe(parseInt(original.slice(-2), 16));
	});

	it("refuses a smart wallet's long signature, and stops asking that wallet", async () => {
		// An ERC-6492 signature wraps the real one with a factory call
		walletSigns(
			(s) =>
				`${s}${'00'.repeat(64)}6492649264926492649264926492649264926492649264926492649264926492` as Hex
		);

		await expect(sign()).rejects.toThrow(
			"Your wallet can't sign a permit LQTY accepts. Close this and start over: you'll approve LQTY in a transaction instead."
		);
		expect(walletSignsPermits(owner.address)).toBe(false);
		expect(walletSignsPermits(PROXY)).toBe(true);
	});

	it('stops asking a wallet that has no typed-data signing', async () => {
		wagmi.signTypedData.mockRejectedValue(
			new UnsupportedProviderMethodError(new Error('eth_signTypedData_v4'))
		);

		await expect(sign()).rejects.toThrow("Your wallet can't sign a permit LQTY accepts.");
		expect(walletSignsPermits(owner.address.toLowerCase() as `0x${string}`)).toBe(false);
	});

	it('passes a rejection through, and asks again next time', async () => {
		const rejection = new UserRejectedRequestError(new Error('User rejected the request.'));
		wagmi.signTypedData.mockRejectedValue(rejection);

		await expect(sign()).rejects.toBe(rejection);
		expect(walletSignsPermits(owner.address)).toBe(true);
	});
});

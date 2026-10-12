import { describe, it, expect, vi, beforeEach } from 'vitest';

/**
 * What the stores hold for one account, across a switch or a disconnect.
 * Nothing cleared the governance state, and the earn pages fetched on mount
 * only, so /stake and /earn kept showing the previous account's stake and
 * deposits.
 */

const { account, accountCallbacks } = vi.hoisted(() => ({
	account: {
		current: {
			address: undefined as `0x${string}` | undefined,
			chainId: 1 as number | undefined,
			isConnected: false,
			isConnecting: false,
			isReconnecting: false
		}
	},
	accountCallbacks: [] as Array<(a: unknown) => void>
}));

vi.mock('@wagmi/core', async (importOriginal) => ({
	...(await importOriginal<typeof import('@wagmi/core')>()),
	getAccount: vi.fn(() => account.current),
	watchAccount: vi.fn((_config, options) => {
		accountCallbacks.push(options.onChange);
		return () => {};
	}),
	disconnect: vi.fn(),
	getBalance: vi.fn(() => new Promise(() => {})),
	readContract: vi.fn(() => new Promise(() => {})),
	readContracts: vi.fn(() => new Promise(() => {}))
}));

// The wallet's own config comes from the on-demand stack
vi.mock('#lib/web3/walletStack.js', () => ({
	loadWalletStack: async () => ({ config: {}, appKit: null }),
	loadedWalletConfig: () => null,
	rememberedConnection: () => 'connected',
	hasAuthorizedInjectedWallet: async () => false
}));

function switchTo(address: `0x${string}` | undefined) {
	account.current = {
		address,
		chainId: address ? 1 : undefined,
		isConnected: address !== undefined,
		isConnecting: false,
		isReconnecting: false
	};
	accountCallbacks.forEach((cb) => cb(account.current));
}

const A = '0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa' as const;
const B = '0xbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb' as const;

async function loadStoresFor(address: `0x${string}`) {
	const stores = await import('#lib/stores/index.js');
	await stores.wallet.start();
	const stop = stores.watchAccountData();
	switchTo(address);

	// A's data, as the pages would have loaded it
	stores.governance.userState = {
		unallocatedLQTY: 900n,
		unallocatedOffset: 0n,
		allocatedLQTY: 0n,
		allocatedOffset: 0n,
		stakedLQTY: 900n,
		stakedOffset: 0n,
		allocations: []
	};
	stores.positions.earnPositions = [
		{ branchId: 0, symbol: 'ETH', deposit: 5n, initialDeposit: 5n, collGain: 0n, yieldGain: 0n }
	];
	stores.positions.earnLoading = true;
	stores.troves.loading = true;
	stores.sbold.position = {
		sboldBalance: 7n,
		boldValue: 7n
	} as typeof stores.sbold.position;
	stores.legacy.positions = {
		branches: [],
		troves: [],
		spDeposits: [],
		stake: { staked: 5n, allocated: 0n, votedInitiatives: [], allocationsKnown: true },
		boldBalance: 0n
	};
	return { ...stores, stop };
}

describe('account data across a wallet change', () => {
	beforeEach(() => {
		vi.resetModules();
		accountCallbacks.length = 0;
		account.current = { ...account.current, address: undefined, isConnected: false };
	});

	it("drops the previous account's stake, deposits and loans on a switch", async () => {
		const { governance, positions, sbold, troves, legacy, stop } = await loadStoresFor(A);

		switchTo(B);

		expect(governance.userState).toBe(null);
		expect(positions.earnPositions).toEqual([]);
		expect(sbold.position).toBe(null);
		expect(troves.troves).toEqual([]);
		expect(legacy.positions).toBe(null);
		stop();
	});

	it('drops them on a disconnect, and leaves no spinner behind', async () => {
		const { governance, positions, troves, stop } = await loadStoresFor(A);

		switchTo(undefined);

		expect(governance.userState).toBe(null);
		expect(positions.earnPositions).toEqual([]);
		expect(positions.earnLoading).toBe(false);
		expect(troves.loading).toBe(false);
		stop();
	});

	it('keeps them on a network switch', async () => {
		const { governance, positions, stop } = await loadStoresFor(A);

		account.current = { ...account.current, chainId: 137 };
		accountCallbacks.forEach((cb) => cb(account.current));

		expect(governance.userState?.stakedLQTY).toBe(900n);
		expect(positions.earnPositions).toHaveLength(1);
		stop();
	});
});

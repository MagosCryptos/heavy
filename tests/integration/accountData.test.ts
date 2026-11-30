import { describe, it, expect, vi, beforeEach } from 'vitest';
import { settled } from '../mocks/settled.js';

/**
 * What the stores hold for one account, across a switch or a disconnect.
 * Nothing cleared the governance state, and the earn pages read on mount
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

// What the account's positions are read from
const readEarnPositions = vi.fn();
vi.mock('#lib/internals/earn/positions.js', async (importOriginal) => ({
	...(await importOriginal<typeof import('#lib/internals/earn/positions.js')>()),
	// The deposits as a value to hold, read through the reader this file replaces
	earnPositionsOf: (account: string) => ({
		key: ['earnPositions', account],
		read: () => readEarnPositions(account)
	}),
	readEarnPositions: (...args: unknown[]) => readEarnPositions(...args)
}));
const getSboldPosition = vi.fn();
vi.mock('#lib/internals/sbold/vault.js', async (importOriginal) => ({
	...(await importOriginal<typeof import('#lib/internals/sbold/vault.js')>()),
	isSboldEnabled: () => true,
	// The position as a value to hold, read through the reader this file replaces
	sboldPositionOf: (account: string) => ({
		key: ['sboldPosition', account],
		read: () => getSboldPosition(account)
	}),
	getSboldPosition: (...args: unknown[]) => getSboldPosition(...args)
}));
// The initiatives the stake is asked about: none, read at once
vi.mock('#lib/internals/governance/readers.js', async (importOriginal) => ({
	...(await importOriginal<typeof import('#lib/internals/governance/readers.js')>()),
	fetchInitiativeAddresses: async () => [],
	fetchKnownInitiatives: async () => ({}),
	fetchUserAllocationHistory: async () => [],
	checkBribeInitiatives: async () => ({})
}));
const readGovernanceUserState = vi.fn();
vi.mock('#lib/internals/governance/userState.js', async (importOriginal) => ({
	...(await importOriginal<typeof import('#lib/internals/governance/userState.js')>()),
	readGovernanceUserState: (...args: unknown[]) => readGovernanceUserState(...args)
}));
// The subgraph never answers: the loans are being read
vi.mock('#lib/internals/graphql/index.js', async (importOriginal) => ({
	...(await importOriginal<typeof import('#lib/internals/graphql/index.js')>()),
	graphQuery: vi.fn(() => new Promise(() => {}))
}));
const readLegacyPositions = vi.fn();
vi.mock('#lib/internals/legacy/positions.js', async (importOriginal) => ({
	...(await importOriginal<typeof import('#lib/internals/legacy/positions.js')>()),
	readLegacyPositions: (...args: unknown[]) => readLegacyPositions(...args)
}));
vi.mock('#lib/internals/web3/env.js', async (importOriginal) => ({
	...(await importOriginal<typeof import('#lib/internals/web3/env.js')>()),
	isLegacyCheckEnabled: () => true
}));

// The wallet's own config comes from the on-demand stack
vi.mock('#lib/internals/web3/wallet/walletStack.js', () => ({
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
	const stopWatching = stores.watchAccountData();
	switchTo(address);
	// A page shows the account's stake, which is what reads it
	const { show } = await import('../mocks/show.svelte.js');
	const stopShowing = show(() => stores.governance.userState);
	const stop = () => {
		stopShowing();
		stopWatching();
	};

	// A's data, as the pages would have loaded it
	readGovernanceUserState.mockResolvedValue({
		unallocatedLQTY: 900n,
		unallocatedOffset: 0n,
		allocatedLQTY: 0n,
		allocatedOffset: 0n,
		stakedLQTY: 900n,
		stakedOffset: 0n,
		allocations: []
	});
	stores.governance.refreshUserState();
	await settled();
	await settled();
	readEarnPositions.mockResolvedValue([
		{ branchId: 0, symbol: 'ETH', deposit: 5n, initialDeposit: 5n, collGain: 0n, yieldGain: 0n }
	]);
	stores.positions.refresh();
	await settled();
	getSboldPosition.mockResolvedValue({ sboldBalance: 7n, boldValue: 7n });
	stores.sbold.refresh();
	await settled();
	readLegacyPositions.mockResolvedValue({
		branches: [],
		troves: [],
		spDeposits: [],
		stake: { staked: 5n, allocated: 0n, votedInitiatives: [], allocationsKnown: true },
		boldBalance: 0n
	});
	stores.legacy.refresh();
	await settled();
	// A read of the deposits is under way
	readEarnPositions.mockReturnValue(new Promise(() => {}));
	stores.positions.refresh();
	stores.troves.refresh(address);
	// Everything is A's, so a test that sees it gone saw it dropped
	expect(stores.positions.earnPositions).toHaveLength(1);
	// Read again, with A's deposits on screen: not a spinner's loading, but
	// it would be one once they were dropped, if the read outlived them
	expect(readEarnPositions).toHaveBeenCalledTimes(2);
	expect(stores.positions.earnLoading).toBe(false);
	expect(stores.troves.loading).toBe(true);
	expect(stores.governance.userState?.stakedLQTY).toBe(900n);
	expect(stores.sbold.position).not.toBe(null);
	expect(stores.legacy.positions).not.toBe(null);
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

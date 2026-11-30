import { describe, it, expect, vi, beforeEach } from 'vitest';
import { settled } from '../mocks/settled.js';

/**
 * An account's reads still in flight when the wallet disconnects or
 * switches: their answers arrive after the stores were cleared, and must
 * not put the old account's loans, deposits, stake, sBOLD or V2-Legacy
 * positions back (accountData.test.ts covers data already loaded).
 */

const { account, accountCallbacks, held } = vi.hoisted(() => ({
	account: {
		current: {
			address: undefined as `0x${string}` | undefined,
			chainId: 1 as number | undefined,
			isConnected: false,
			isConnecting: false,
			isReconnecting: false
		}
	},
	accountCallbacks: [] as Array<(a: unknown) => void>,
	// Each held read, by reader, answered or failed by the test
	held: {} as Record<string, { resolve: (value: unknown) => void; reject: (e: Error) => void }>
}));

function hold(name: string) {
	return () =>
		new Promise((resolve, reject) => {
			held[name] = { resolve, reject };
		});
}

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
vi.mock('#lib/internals/web3/wallet/walletStack.js', () => ({
	loadWalletStack: async () => ({ config: {}, appKit: null }),
	loadedWalletConfig: () => null,
	rememberedConnection: () => 'connected',
	hasAuthorizedInjectedWallet: async () => false
}));
vi.mock('#lib/internals/graphql/index.js', async (importOriginal) => ({
	...(await importOriginal<typeof import('#lib/internals/graphql/index.js')>()),
	graphQuery: vi.fn(hold('subgraph'))
}));
vi.mock('#lib/internals/troves/live.js', async (importOriginal) => ({
	...(await importOriginal<typeof import('#lib/internals/troves/live.js')>()),
	readLive: vi.fn(hold('live'))
}));
vi.mock('#lib/internals/troves/chainIndex.js', async (importOriginal) => ({
	...(await importOriginal<typeof import('#lib/internals/troves/chainIndex.js')>()),
	findOwnerTroves: vi.fn(hold('chain'))
}));
vi.mock('#lib/internals/troves/unindexed.js', () => ({ findUnindexed: vi.fn(hold('unindexed')) }));
vi.mock('#lib/internals/earn/positions.js', () => {
	const readEarnPositions = vi.fn(hold('earn'));
	return {
		readEarnPositions,
		// The deposits as a value to hold, read through the reader above
		earnPositionsOf: (account: string) => ({
			key: ['earnPositions', account],
			read: () => readEarnPositions()
		})
	};
});
// The initiatives the stake is asked about: none, read at once
vi.mock('#lib/internals/governance/readers.js', async (importOriginal) => ({
	...(await importOriginal<typeof import('#lib/internals/governance/readers.js')>()),
	fetchInitiativeAddresses: async () => [],
	fetchKnownInitiatives: async () => ({}),
	fetchUserAllocationHistory: async () => [],
	checkBribeInitiatives: async () => ({})
}));
vi.mock('#lib/internals/governance/userState.js', async (importOriginal) => ({
	...(await importOriginal<typeof import('#lib/internals/governance/userState.js')>()),
	readGovernanceUserState: vi.fn(hold('governance'))
}));
vi.mock('#lib/internals/sbold/vault.js', async (importOriginal) => {
	const getSboldPosition = vi.fn(hold('sbold'));
	return {
		...(await importOriginal<typeof import('#lib/internals/sbold/vault.js')>()),
		isSboldEnabled: () => true,
		getSboldPosition,
		// The position as a value to hold, read through the reader above
		sboldPositionOf: (account: string) => ({
			key: ['sboldPosition', account],
			read: () => getSboldPosition()
		})
	};
});
vi.mock('#lib/internals/legacy/positions.js', async (importOriginal) => ({
	...(await importOriginal<typeof import('#lib/internals/legacy/positions.js')>()),
	readLegacyPositions: vi.fn(hold('legacy'))
}));

const A = '0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa' as const;
const B = '0xbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb' as const;
const TROVE_ID = '0x2a';
const WAD = 10n ** 18n;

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

// A's answers, as each reader would give them
const A_ANSWERS: Record<string, unknown> = {
	subgraph: {
		troves: [
			{
				id: `0:${TROVE_ID}`,
				troveId: TROVE_ID,
				borrower: A,
				status: 'active',
				collateral: { id: '0', collIndex: 0 },
				deposit: (10n * WAD).toString(),
				debt: (5000n * WAD).toString(),
				stake: '0',
				interestRate: (5n * WAD) / 100n + '',
				interestBatch: null,
				createdAt: '1',
				updatedAt: '1',
				closedAt: null,
				mightBeLeveraged: false
			}
		]
	},
	live: [
		{
			status: 'fulfilled',
			value: {
				branchId: 0,
				troveId: TROVE_ID,
				key: `0:${TROVE_ID}`,
				data: {
					entireDebt: 5000n * WAD,
					entireColl: 10n * WAD,
					redistBoldDebtGain: 0n,
					redistCollGain: 0n,
					accruedInterest: 0n,
					recordedDebt: 5000n * WAD,
					annualInterestRate: (5n * WAD) / 100n,
					weightedRecordedDebt: 0n,
					accruedBatchManagementFee: 0n,
					lastInterestRateAdjTime: 0n
				},
				status: 1,
				batchManager: null
			}
		}
	],
	chain: { troves: [{ branchId: 0, troveId: TROVE_ID }], unaccounted: 0 },
	earn: [
		{ branchId: 0, symbol: 'ETH', deposit: 5n, initialDeposit: 5n, collGain: 0n, yieldGain: 0n }
	],
	governance: {
		unallocatedLQTY: 900n,
		unallocatedOffset: 0n,
		allocatedLQTY: 0n,
		allocatedOffset: 0n,
		stakedLQTY: 900n,
		stakedOffset: 0n,
		allocations: []
	},
	sbold: { sboldBalance: 7n, boldValue: 7n },
	legacy: {
		branches: [],
		troves: [],
		spDeposits: [],
		stake: { staked: 5n, allocated: 0n, votedInitiatives: [], allocationsKnown: true },
		boldBalance: 0n
	}
};

async function startReadsFor(address: `0x${string}`) {
	const stores = await import('#lib/stores/index.js');
	await stores.wallet.start();
	switchTo(address);
	// A page shows the account's stake and loans, which is what reads them:
	// the stake once the initiatives it is asked about are listed, the loans'
	// live figures once they are
	const { show } = await import('../mocks/show.svelte.js');
	const stopShowing = show(() => [stores.governance.userState, stores.troves.troves]);
	const stop = stopShowing;

	stores.troves.refresh();
	stores.positions.refresh();
	stores.sbold.refresh();
	stores.legacy.refresh();
	await settled();
	await settled();
	return { ...stores, stop };
}

type Stores = Awaited<ReturnType<typeof startReadsFor>>;

function expectNothingOfA(stores: Stores) {
	expect(stores.troves.troves).toEqual([]);
	expect(stores.troves.reads).toEqual({});
	expect(stores.positions.earnPositions).toEqual([]);
	expect(stores.positions.earnLoading).toBe(false);
	expect(stores.sbold.position).toBe(null);
	expect(stores.governance.userState).toBe(null);
	expect(stores.legacy.positions).toBe(null);
	expect(stores.legacy.loading).toBe(false);
}

describe("an account's reads that land after it's gone", () => {
	beforeEach(() => {
		vi.resetModules();
		accountCallbacks.length = 0;
		for (const name of Object.keys(held)) delete held[name];
		account.current = { ...account.current, address: undefined, isConnected: false };
	});

	it('put nothing back after a disconnect', async () => {
		const stores = await startReadsFor(A);
		expect(Object.keys(held).sort()).toEqual(
			['earn', 'governance', 'legacy', 'sbold', 'subgraph'].sort()
		);

		switchTo(undefined);
		for (const name of Object.keys(held)) held[name]!.resolve(A_ANSWERS[name]);
		await settled();

		expectNothingOfA(stores);
		expect(stores.troves.loading).toBe(false);
		// Nothing went on to read A's loans on the chain
		expect(held.live).toBeUndefined();
		stores.stop();
	});

	it('put nothing back after a switch to another account', async () => {
		const stores = await startReadsFor(A);

		switchTo(B);
		for (const name of Object.keys(held)) held[name]!.resolve(A_ANSWERS[name]);
		await settled();

		expectNothingOfA(stores);
		// The page shows B's loans now, and what answered was asked for A
		expect(stores.troves.loading).toBe(true);
		stores.stop();
	});

	// The subgraph answered for A before the switch; the chain's figures for
	// A's loan arrive after it
	it("drop A's live figures that land after the switch", async () => {
		const stores = await startReadsFor(A);
		held.subgraph!.resolve(A_ANSWERS.subgraph);
		await settled();
		expect(stores.troves.troves).toHaveLength(1);
		expect(held.live).toBeDefined();

		switchTo(B);
		held.live!.resolve(A_ANSWERS.live);
		await settled();

		expect(stores.troves.troves).toEqual([]);
		expect(stores.troves.reads).toEqual({});
		stores.stop();
	});

	// With the subgraph down, the troves come from the chain listing instead
	it("drop A's chain listing that lands after a disconnect", async () => {
		const stores = await startReadsFor(A);
		held.subgraph!.reject(new Error('subgraph down'));
		await settled();
		expect(held.chain).toBeDefined();

		switchTo(undefined);
		held.chain!.resolve(A_ANSWERS.chain);
		await settled();
		if (held.live) held.live.resolve(A_ANSWERS.live);
		await settled();

		expect(stores.troves.troves).toEqual([]);
		expect(stores.troves.source).toBe('subgraph');
		expect(stores.troves.error).toBe(null);
		expect(stores.troves.loading).toBe(false);
		stores.stop();
	});
});

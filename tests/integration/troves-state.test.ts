import { describe, it, expect, beforeEach, vi, afterEach } from 'vitest';
import { invalidate } from '#lib/web3state/invalidation.js';
import { troves } from '#lib/state/loans/troves.svelte.js';
import { graphQuery } from '#lib/internals/graphql/index.js';
import { isLiveTroveStatus } from '#lib/internals/protocol/rules.js';
import type { Trove, TrovesByAccountResponse } from '#lib/internals/graphql/index.js';
import { parse, print } from 'graphql';
import { flushSync } from 'svelte';
import { settled } from '../mocks/settled.js';
import { show } from '#lib/web3state/testing.svelte.js';
import { createReactiveState } from '../mocks/reactiveState.svelte.js';

// The wallet, with an address the state object's sources track
const wallet = createReactiveState<{ address: string | undefined }>({ address: undefined });
vi.mock('#lib/state/account/wallet.svelte.js', () => ({
	wallet: {
		get address() {
			return wallet.address;
		}
	}
}));

// The stop of the page that shows the loans, while one does
let leavePage: (() => void) | null = null;

/** The wallet connects as `borrower`, switches to it, or (undefined) disconnects */
function connect(borrower: string | undefined) {
	wallet.address = borrower;
	flushSync();
}

/**
 * Lists `borrower`'s loans: the first time by a page coming to show them, as
 * the dashboard does, and after that by `refresh()`, as its Retry does
 */
function list(borrower: string) {
	connect(borrower);
	if (leavePage) return troves.refresh();
	leavePage = show(() => [
		troves.troves,
		troves.loading,
		troves.reading,
		troves.error,
		troves.unlistedCount
	]);
}

/** The page that shows the loans is left, and the wallet disconnects */
function leave() {
	leavePage?.();
	leavePage = null;
	connect(undefined);
}

// Mock the graphql client
vi.mock('#lib/internals/graphql/index.js', async (importOriginal) => {
	const original = await importOriginal<typeof import('#lib/internals/graphql/index.js')>();
	return {
		...original,
		graphQuery: vi.fn()
	};
});

// Mock on-chain trove reads
const mockGetLatestTroveData = vi.fn();
// TroveManager.Status: 1 active, 2 closedByOwner, 3 closedByLiquidation, 4 zombie
const mockGetTroveStatus = vi.fn().mockResolvedValue(1);
const mockGetTroveBatchManager = vi.fn().mockResolvedValue(null);
vi.mock('#lib/internals/troves/troveData.js', async (importOriginal) => ({
	...(await importOriginal<typeof import('#lib/internals/troves/troveData.js')>()),
	getLatestTroveData: (...args: unknown[]) => mockGetLatestTroveData(...args),
	getTroveStatus: (...args: unknown[]) => mockGetTroveStatus(...args),
	getTroveBatchManager: (...args: unknown[]) => mockGetTroveBatchManager(...args)
}));

// The chain-only listing, used when the subgraph fails. By default it fails
// too, so a subgraph error stays an error.
const mockFindOwnerTroves = vi.fn();
vi.mock('#lib/internals/troves/chainIndex.js', () => ({
	findOwnerTroves: (...args: unknown[]) => mockFindOwnerTroves(...args)
}));
// Loans the subgraph lacks, found on the chain (troves/unindexed.ts); by
// default there are none
const mockFindUnindexed = vi.fn();
vi.mock('#lib/internals/troves/unindexed.js', () => ({
	findUnindexed: (...args: unknown[]) => mockFindUnindexed(...args)
}));
const mockFindTroveById = vi.fn();
vi.mock('#lib/internals/troves/lookup.js', () => ({
	findTroveById: (...args: unknown[]) => mockFindTroveById(...args)
}));
// No timer of its own runs: a test ticks the block clock by hand
vi.mock('#lib/web3state/poll.js', () => ({ poll: () => vi.fn() }));
// What is read once a block is on the block clock's beat
const blockTicks: { tick: () => void; stop: ReturnType<typeof vi.fn> }[] = [];
vi.mock('#lib/web3state/blockClock.js', () => ({
	everyBlock: (tick: () => void) => {
		const stop = vi.fn();
		blockTicks.push({ tick, stop });
		return stop;
	},
	// What the test kit empties after each test: this clock keeps no beat
	forgetBeats: () => {}
}));

function latestTroveData(entireDebt: bigint, entireColl: bigint) {
	return {
		entireDebt,
		entireColl,
		redistBoldDebtGain: 0n,
		redistCollGain: 0n,
		accruedInterest: 0n,
		recordedDebt: entireDebt,
		annualInterestRate: 50000000000000000n,
		weightedRecordedDebt: 0n,
		accruedBatchManagementFee: 0n,
		lastInterestRateAdjTime: 0n
	};
}

// Mock prices state object
vi.mock('#lib/state/protocol/prices.svelte.js', () => ({
	prices: {
		getRawPrice: vi.fn((symbol: string) => {
			const prices: Record<string, bigint> = {
				ETH: BigInt('3500000000000000000000'), // $3500
				WSTETH: BigInt('4000000000000000000000'), // $4000
				RETH: BigInt('3800000000000000000000') // $3800
			};
			return prices[symbol];
		}),
		formattedPrices: {
			ETH: 3500,
			WSTETH: 4000,
			RETH: 3800
		},
		loading: false
	}
}));

// Sample trove data matching subgraph schema
const mockTrove: Trove = {
	id: '0x123-0',
	troveId: '12345',
	borrower: '0xabc123',
	debt: '10000000000000000000000', // 10,000 BOLD
	deposit: '5000000000000000000', // 5 ETH
	stake: '5000000000000000000',
	interestRate: '50000000000000000', // 5%
	createdAt: '1700000000',
	updatedAt: '1700000000',
	closedAt: null,
	status: 'active',
	collateral: {
		id: '0x0',
		collIndex: 0 // ETH
	},
	interestBatch: null,
	mightBeLeveraged: false
};

const mockClosedTrove: Trove = {
	...mockTrove,
	id: '0x456-1',
	troveId: '67890',
	status: 'closed',
	closedAt: '1700100000',
	collateral: {
		id: '0x1',
		collIndex: 1 // WSTETH
	}
};

// A partial redemption: still open on-chain, still holding collateral and debt
const mockRedeemedTrove: Trove = {
	...mockTrove,
	id: '0x789-2',
	troveId: '13579',
	status: 'redeemed',
	closedAt: null,
	collateral: {
		id: '0x2',
		collIndex: 2 // RETH
	}
};

const BORROWER = '0xabc123';

/**
 * The account's loans as the subgraph lists them, through refresh. Unless
 * `live` is false it waits for the first live read, which refresh starts and
 * the listing doesn't wait for: set what the live mocks say before.
 */
async function loadLoans(rows: Trove[], live = true) {
	vi.mocked(graphQuery).mockResolvedValueOnce({ troves: rows });
	list(BORROWER);
	await settled();
	if (live && rows.some((t) => isLiveTroveStatus(t.status))) {
		await vi.waitFor(() => expect(troves.troves.map((t) => t.figures)).not.toContain('indexed'));
	}
}

describe('troves', () => {
	beforeEach(() => {
		vi.clearAllMocks();
		// What a test set stays set otherwise, and a live read that lands during
		// a later test would apply it: a trove another test closed on the chain
		mockGetTroveStatus.mockReset().mockResolvedValue(1);
		mockGetTroveBatchManager.mockReset().mockResolvedValue(null);
		mockGetLatestTroveData.mockReset().mockRejectedValue(new Error('not mocked'));
		mockFindOwnerTroves.mockRejectedValue(new Error('RPC unavailable'));
		mockFindUnindexed.mockResolvedValue({ rows: [], reads: [], missing: 0 });
		leave();
	});

	afterEach(() => {
		leave();
	});

	describe('initialization', () => {
		it('starts with empty state', () => {
			expect(troves.troves).toEqual([]);
			expect(troves.loading).toBe(false);
			expect(troves.error).toBe(null);
		});

		it('has empty derived values initially', () => {
			expect(troves.troves).toEqual([]);
			expect(troves.activeTroves).toEqual([]);
			expect(troves.totalDebt).toBe(0n);
		});
	});

	describe('refresh', () => {
		it('fetches troves for a borrower address', async () => {
			const mockResponse: TrovesByAccountResponse = {
				troves: [mockTrove]
			};
			vi.mocked(graphQuery).mockResolvedValueOnce(mockResponse);

			list('0xabc123');
			await settled();

			expect(graphQuery).toHaveBeenCalledWith(expect.anything(), {
				borrower: '0xabc123'
			});
			expect(troves.troves).toHaveLength(1);
			expect(troves.loading).toBe(false);
		});

		// A subgraph that is not this deployment's can list a loan on a branch the
		// app has no contracts for; the account's other loans still show
		it('leaves out a loan on a branch this deployment lacks', async () => {
			const stranger: Trove = { ...mockTrove, id: '9:0x9', collateral: { id: '9', collIndex: 9 } };
			vi.mocked(graphQuery).mockResolvedValueOnce({ troves: [stranger, mockTrove] });
			const logged = vi.spyOn(console, 'error').mockImplementation(() => {});

			list('0xabc123');
			await settled();

			expect(troves.troves.map((t) => t.troveId)).toEqual([mockTrove.troveId]);
			expect(troves.error).toBeNull();
			expect(logged).toHaveBeenCalledWith(expect.stringContaining('9:0x9'));
			logged.mockRestore();
		});

		// A burned trove's owner moves to previousOwner, so the account's
		// liquidated troves, surplus and all, never came back
		it('asks for the troves the account lost to liquidation too', async () => {
			vi.mocked(graphQuery).mockResolvedValueOnce({ troves: [] });

			list('0xabc123');
			await settled();

			const document = parse(vi.mocked(graphQuery).mock.calls.at(-1)![0] as string);
			const where = print(document).replace(/\s+/g, ' ');
			expect(where).toContain(
				'where: {or: [{borrower: $borrower}, {previousOwner: $borrower, status: liquidated}]}'
			);
		});

		it('lowercases borrower address before query', async () => {
			const mockResponse: TrovesByAccountResponse = { troves: [] };
			vi.mocked(graphQuery).mockResolvedValueOnce(mockResponse);

			list('0xABC123DEF');
			await settled();

			expect(graphQuery).toHaveBeenCalledWith(expect.anything(), {
				borrower: '0xabc123def'
			});
		});

		it('sets loading state during fetch', async () => {
			let resolveRequest: (value: TrovesByAccountResponse) => void;
			const promise = new Promise<TrovesByAccountResponse>((resolve) => {
				resolveRequest = resolve;
			});
			vi.mocked(graphQuery).mockReturnValueOnce(promise);

			list('0xabc123');
			expect(troves.loading).toBe(true);

			resolveRequest!({ troves: [] });
			await settled();

			expect(troves.loading).toBe(false);
		});

		// The dashboard swapped its cards for a spinner after each transaction
		it('is not loading while the loans it holds are listed again', async () => {
			await loadLoans([mockTrove]);
			vi.mocked(graphQuery).mockReturnValueOnce(new Promise(() => {}));

			list(BORROWER);

			expect(troves.reading).toBe(true);
			expect(troves.loading).toBe(false);
			expect(troves.activeTroves).toHaveLength(1);
		});

		// A first loan, just opened: "no positions" would be the list from before it
		it('is loading while a list with no open loan is read again', async () => {
			await loadLoans([mockClosedTrove]);
			expect(troves.loading).toBe(false);
			vi.mocked(graphQuery).mockReturnValueOnce(new Promise(() => {}));

			list(BORROWER);

			expect(troves.loading).toBe(true);
		});

		it('is not loading while a list that failed is tried again: the failure shows', async () => {
			vi.spyOn(console, 'error').mockImplementation(() => {});
			vi.mocked(graphQuery).mockRejectedValueOnce(new Error('subgraph down'));
			list(BORROWER);
			await settled();
			expect(troves.error).not.toBe(null);
			vi.mocked(graphQuery).mockReturnValueOnce(new Promise(() => {}));

			list(BORROWER);

			expect(troves.reading).toBe(true);
			expect(troves.error).not.toBe(null);
			expect(troves.loading).toBe(false);
		});

		// A's query landing after B's put A's loans on B's screen, where a
		// repay or top-up would fund A's trove
		it('ignores an earlier account’s query that lands after the current one’s', async () => {
			let releaseA!: (value: TrovesByAccountResponse) => void;
			vi.mocked(graphQuery)
				.mockReturnValueOnce(new Promise((resolve) => (releaseA = resolve)))
				.mockResolvedValueOnce({ troves: [{ ...mockTrove, id: 'b-1', troveId: '2' }] });

			// The chain check would find a loan for A too
			mockFindUnindexed.mockImplementation(async (owner: string) => ({
				rows: owner === '0xaaa' ? [{ ...mockTrove, id: 'a-2', troveId: '3' }] : [],
				reads: [],
				missing: 0
			}));

			list('0xaaa');
			list('0xbbb');
			await settled();
			releaseA({ troves: [{ ...mockTrove, id: 'a-1', troveId: '1' }] });
			await settled();

			expect(troves.troves.map((t) => t.id)).toEqual(['b-1']);
		});

		it('handles fetch errors gracefully', async () => {
			const error = new Error('Network error');
			vi.mocked(graphQuery).mockRejectedValueOnce(error);

			list('0xabc123');
			await settled();

			expect(troves.error).toEqual(error);
			expect(troves.loading).toBe(false);
			expect(troves.troves).toEqual([]);
		});

		it('clears previous error on new fetch', async () => {
			// First fetch fails
			vi.mocked(graphQuery).mockRejectedValueOnce(new Error('Failed'));
			list('0xabc123');
			await settled();
			expect(troves.error).not.toBe(null);

			// Second fetch succeeds
			vi.mocked(graphQuery).mockResolvedValueOnce({ troves: [] });
			list('0xabc123');
			await settled();

			expect(troves.error).toBe(null);
		});
	});

	describe('derived troves', () => {
		it('formats raw troves with collateral symbol', async () => {
			const mockResponse: TrovesByAccountResponse = { troves: [mockTrove] };
			vi.mocked(graphQuery).mockResolvedValueOnce(mockResponse);

			list('0xabc123');
			await settled();

			const formatted = troves.troves[0];
			expect(formatted!.collateralSymbol).toBe('ETH'); // Mapped from index 0
			expect(formatted!.deposit).toBe(BigInt(mockTrove.deposit));
			expect(formatted!.debt).toBe(BigInt(mockTrove.debt));
			expect(formatted!.status).toBe('active');
		});

		it('calculates interest rate percentage', async () => {
			const mockResponse: TrovesByAccountResponse = { troves: [mockTrove] };
			vi.mocked(graphQuery).mockResolvedValueOnce(mockResponse);

			list('0xabc123');
			await settled();

			// 5% = 50000000000000000 / 1e18 * 100
			expect(troves.troves[0]!.interestRatePercent).toBeCloseTo(5, 1);
		});
	});

	describe('delegated (batched) troves', () => {
		// The subgraph zeroes Trove.interestRate when a trove joins a batch,
		// because the rate is then tracked at batch level. Reading the trove
		// field alone showed every delegated loan at 0% — and fed that 0% into
		// redemption risk and rate comparison, not just the display.
		const batchedTrove: Trove = {
			...mockTrove,
			id: '0x789-0',
			troveId: '55555',
			interestRate: '0',
			interestBatch: {
				id: '0:0xbatchmanager',
				batchManager: '0xbatchmanager',
				annualInterestRate: '55000000000000000', // 5.5%
				annualManagementFee: '1000000000000000'
			}
		};

		it('reports the batch rate, not the zeroed trove field', async () => {
			await loadLoans([batchedTrove], false);

			expect(troves.troves[0]!.interestRate).toBe(55000000000000000n);
			expect(troves.troves[0]!.interestRatePercent).toBeCloseTo(5.5, 6);
		});

		it('marks the trove as delegated and names the manager', async () => {
			await loadLoans([batchedTrove], false);

			expect(troves.troves[0]!.isInBatch).toBe(true);
			expect(troves.troves[0]!.batchManager).toBe('0xbatchmanager');
		});

		it('still reads the trove field for an undelegated trove', async () => {
			await loadLoans([mockTrove], false);

			expect(troves.troves[0]!.interestRate).toBe(50000000000000000n);
			expect(troves.troves[0]!.isInBatch).toBe(false);
		});
	});

	describe('live on-chain balances', () => {
		// The subgraph only knows what the last event recorded. Interest accrues
		// with no event at all, and a liquidation elsewhere on the branch
		// redistributes debt onto this trove silently — so the indexed figures
		// drift below the real position and understate risk.
		beforeEach(() => {
			leave();
			mockGetLatestTroveData.mockReset();
		});

		it('prefers live balances over the indexed ones', async () => {
			// Indexed: 10,000 BOLD / 5 ETH. On-chain: interest accrued + a
			// redistribution landed.
			mockGetLatestTroveData.mockResolvedValue(
				latestTroveData(10_500000000000000000000n, 5100000000000000000n)
			);

			await loadLoans([mockTrove]);

			expect(troves.troves[0]!.debt).toBe(10_500000000000000000000n);
			expect(troves.troves[0]!.deposit).toBe(5100000000000000000n);
		});

		// A redemption, a liquidation or interest someone else's transaction
		// lands stayed off screen until the page was left
		it('reads them again once a block while a page shows them, until it is left', async () => {
			mockGetLatestTroveData.mockResolvedValue(
				latestTroveData(10_000000000000000000000n, 5000000000000000000n)
			);
			await loadLoans([mockTrove]);

			const watched = blockTicks.at(-1)!;

			// Redeemed meanwhile
			mockGetLatestTroveData.mockResolvedValue(
				latestTroveData(4_000000000000000000000n, 2000000000000000000n)
			);
			watched.tick();
			await vi.waitFor(() => expect(troves.troves[0]!.debt).toBe(4_000000000000000000000n));
			expect(troves.troves[0]!.deposit).toBe(2000000000000000000n);

			leave();
			await settled();
			expect(watched.stop).toHaveBeenCalledTimes(1);
		});

		// Each tick replaced the read still running, so on a slow RPC no live
		// read landed, and the loan kept its old figures, still marked live
		it('lets a live read slower than a block land', async () => {
			mockGetLatestTroveData.mockResolvedValue(
				latestTroveData(10_000000000000000000000n, 5000000000000000000n)
			);
			await loadLoans([mockTrove]);
			const watched = blockTicks.at(-1)!;
			mockGetLatestTroveData.mockClear();
			let land!: () => void;
			mockGetLatestTroveData.mockReturnValueOnce(
				new Promise((resolve) => {
					land = () => resolve(latestTroveData(4_000000000000000000000n, 2000000000000000000n));
				})
			);

			watched.tick();
			await vi.waitFor(() => expect(mockGetLatestTroveData).toHaveBeenCalledTimes(1));
			// The next block comes while it is still out
			watched.tick();
			land();

			await vi.waitFor(() => expect(troves.troves[0]!.debt).toBe(4_000000000000000000000n));
			expect(mockGetLatestTroveData).toHaveBeenCalledTimes(1);
		});

		it('reads on-chain data per branch and trove', async () => {
			mockGetLatestTroveData.mockResolvedValue(latestTroveData(1n, 1n));

			await loadLoans([mockTrove]);

			expect(mockGetLatestTroveData).toHaveBeenCalledWith(0, BigInt(mockTrove.troveId));
		});

		it('falls back to indexed values before the reads land', async () => {
			mockGetLatestTroveData.mockReturnValue(new Promise(() => {}));
			await loadLoans([mockTrove], false);

			expect(troves.troves[0]!.debt).toBe(BigInt(mockTrove.debt));
			expect(troves.troves[0]!.deposit).toBe(BigInt(mockTrove.deposit));
		});

		it('keeps the indexed position when the on-chain read fails', async () => {
			mockGetLatestTroveData.mockRejectedValue(new Error('rpc down'));

			await loadLoans([mockTrove]);

			expect(troves.troves[0]!.debt).toBe(BigInt(mockTrove.debt));
			expect(troves.error).toBe(null);
		});

		// The loan page sized a flash loan, checked the MCR and capped Max repay
		// from these figures; the indexed ones can be a repayment or a
		// redemption behind (up to 10% on the live branches)
		describe('figures', () => {
			it("says where a trove's figures come from: indexed, then live", async () => {
				let landed!: (value: unknown) => void;
				mockGetLatestTroveData.mockReturnValue(new Promise((resolve) => (landed = resolve)));
				await loadLoans([mockTrove], false);
				expect(troves.troves[0]!.figures).toBe('indexed');

				landed(latestTroveData(10_500n * 10n ** 18n, 5n * 10n ** 18n));
				await vi.waitFor(() => expect(troves.troves[0]!.figures).toBe('live'));

				expect(troves.troves[0]!.figures).toBe('live');
			});

			it('says failed when the first read fails, and shows the indexed figures', async () => {
				mockGetLatestTroveData.mockRejectedValue(new Error('rpc down'));

				await loadLoans([mockTrove]);

				expect(troves.troves[0]!.figures).toBe('failed');
				expect(troves.troves[0]!.debt).toBe(BigInt(mockTrove.debt));
			});

			// The post-transaction refresh got a 429: the loan page went back to
			// the subgraph's numbers, from before the repayment it was refreshing
			it('keeps the last live figures when a refresh fails, and says they are failed', async () => {
				mockGetLatestTroveData.mockResolvedValue(
					latestTroveData(10_500n * 10n ** 18n, 5n * 10n ** 18n)
				);
				await loadLoans([mockTrove]);
				mockGetLatestTroveData.mockRejectedValue(new Error('429'));

				troves.refreshLive();
				await settled();

				expect(troves.troves[0]!.debt).toBe(10_500n * 10n ** 18n);
				expect(troves.troves[0]!.figures).toBe('failed');
			});

			it('says live again once a read lands', async () => {
				mockGetLatestTroveData.mockRejectedValue(new Error('429'));
				await loadLoans([mockTrove]);
				mockGetLatestTroveData.mockResolvedValue(
					latestTroveData(9_000n * 10n ** 18n, 5n * 10n ** 18n)
				);

				troves.refreshLive();
				await settled();

				expect(troves.troves[0]!.figures).toBe('live');
				expect(troves.troves[0]!.debt).toBe(9_000n * 10n ** 18n);
			});

			it('judges each trove on its own read', async () => {
				const second: Trove = { ...mockTrove, id: '0x456-0', troveId: '67890' };
				mockGetLatestTroveData.mockResolvedValue(
					latestTroveData(10_500n * 10n ** 18n, 5n * 10n ** 18n)
				);
				await loadLoans([mockTrove, second]);
				mockGetLatestTroveData.mockImplementation(async (_branch: number, id: bigint) => {
					if (id === 67890n) throw new Error('rpc down');
					return latestTroveData(11_000n * 10n ** 18n, 5n * 10n ** 18n);
				});

				troves.refreshLive();
				await settled();

				const [first, other] = troves.troves;
				expect([first!.figures, first!.debt]).toEqual(['live', 11_000n * 10n ** 18n]);
				expect([other!.figures, other!.debt]).toEqual(['failed', 10_500n * 10n ** 18n]);
			});

			// The chain said it was closed; the subgraph still lists it active
			it('keeps a close the chain reported when the next refresh fails', async () => {
				mockGetLatestTroveData.mockResolvedValue(latestTroveData(0n, 0n));
				mockGetTroveStatus.mockResolvedValue(2);
				await loadLoans([mockTrove]);
				expect(troves.troves[0]!.status).toBe('closed');
				mockGetLatestTroveData.mockRejectedValue(new Error('429'));

				troves.refreshLive();
				await settled();

				expect(troves.troves[0]!.status).toBe('closed');
			});

			it('is forgotten with the rest on clear()', async () => {
				mockGetLatestTroveData.mockRejectedValue(new Error('429'));
				await loadLoans([mockTrove]);

				leave();

				expect(troves.failed).toEqual({});
			});
		});

		it('does not read closed troves', async () => {
			await loadLoans([mockClosedTrove]);

			expect(mockGetLatestTroveData).not.toHaveBeenCalled();
		});

		it('forgets what it read, and what failed, once no open loan is left to read', async () => {
			mockGetLatestTroveData.mockResolvedValue(latestTroveData(1n, 1n));
			await loadLoans([mockTrove]);
			mockGetLatestTroveData.mockRejectedValue(new Error('429'));
			troves.refreshLive();
			await settled();
			expect(Object.keys(troves.reads)).toHaveLength(1);
			expect(Object.keys(troves.failed)).toHaveLength(1);

			await loadLoans([mockClosedTrove]);
			troves.refreshLive();
			await settled();

			expect(troves.reads).toEqual({});
			expect(troves.failed).toEqual({});
		});

		it('drops what it read of the previous account’s loans at once, not when the new list lands', async () => {
			mockGetLatestTroveData.mockResolvedValue(latestTroveData(1n, 1n));
			await loadLoans([mockTrove]);
			mockGetLatestTroveData.mockRejectedValue(new Error('429'));
			troves.refreshLive();
			await settled();
			vi.mocked(graphQuery).mockReturnValueOnce(new Promise(() => {}));

			list('0xbbb');

			expect(troves.reads).toEqual({});
			expect(troves.failed).toEqual({});
		});

		it('clear() drops live balances', async () => {
			mockGetLatestTroveData.mockResolvedValue(latestTroveData(1n, 1n));
			await loadLoans([mockTrove]);

			leave();

			expect(troves.reads).toEqual({});
		});
	});

	// After a close confirms, the subgraph keeps listing the trove as active
	// until it indexes the event. The loan page re-read it on-chain and still
	// showed it open, with its adjust tabs.
	describe('live trove status', () => {
		beforeEach(() => {
			leave();
			mockGetLatestTroveData.mockReset().mockResolvedValue(latestTroveData(0n, 0n));
			mockGetTroveStatus.mockReset().mockResolvedValue(1);
		});

		it('reports a trove the chain has closed as closed before the subgraph does', async () => {
			mockGetTroveStatus.mockResolvedValue(2);

			await loadLoans([mockTrove]);

			expect(troves.troves[0]!.status).toBe('closed');
			expect(troves.activeTroves).toHaveLength(0);
		});

		it('reports a trove the chain has liquidated as liquidated', async () => {
			mockGetTroveStatus.mockResolvedValue(3);

			await loadLoans([mockTrove]);

			expect(troves.troves[0]!.status).toBe('liquidated');
			expect(troves.activeTroves).toHaveLength(0);
		});

		it('keeps an open trove open, and flags a zombie one', async () => {
			mockGetTroveStatus.mockResolvedValue(4);

			await loadLoans([mockTrove]);

			expect(troves.troves[0]!.status).toBe('active');
			expect(troves.troves[0]!.isZombie).toBe(true);
			expect(troves.activeTroves).toHaveLength(1);
		});

		it('keeps the indexed status when the status read fails', async () => {
			mockGetTroveStatus.mockRejectedValue(new Error('rpc down'));

			await loadLoans([mockTrove]);

			expect(troves.troves[0]!.status).toBe('active');
			expect(troves.troves[0]!.isZombie).toBe(null);
		});

		// The figures are kept under the account: its own, a disconnect old,
		// and read again within a block
		it('shows what the chain last reported for an account that comes back', async () => {
			mockGetTroveStatus.mockResolvedValue(2);
			await loadLoans([mockTrove]);

			leave();
			expect(troves.troves).toEqual([]);
			// The account comes back later, not in the turn its page was left
			await settled();
			mockGetLatestTroveData.mockReturnValue(new Promise(() => {}));
			await loadLoans([mockTrove], false);

			expect(troves.troves[0]!.status).toBe('closed');
		});
	});

	describe('live batch membership', () => {
		// The rate form picks its submit path from isInBatch. After a confirmed
		// join or removal the subgraph keeps reporting the old membership until it
		// indexes the event, and the post-transaction refresh is refreshLive —
		// so without a live read the next submit takes the wrong path and reverts.
		const batchedTrove: Trove = {
			...mockTrove,
			id: '0x789-0',
			troveId: '55555',
			interestRate: '0',
			interestBatch: {
				id: '0:0xbatchmanager',
				batchManager: '0xbatchmanager',
				annualInterestRate: '55000000000000000',
				annualManagementFee: '1000000000000000'
			}
		};

		beforeEach(() => {
			leave();
			mockGetLatestTroveData.mockReset();
			mockGetLatestTroveData.mockResolvedValue(latestTroveData(1n, 1n));
		});

		afterEach(() => {
			mockGetTroveBatchManager.mockReset();
			mockGetTroveBatchManager.mockResolvedValue(null);
		});

		it('reports a removed trove as self-managed while the subgraph still names the batch', async () => {
			mockGetTroveBatchManager.mockResolvedValueOnce(null);

			await loadLoans([batchedTrove]);

			expect(troves.troves[0]!.isInBatch).toBe(false);
			expect(troves.troves[0]!.batchManager).toBe(null);
		});

		it('reports a newly joined trove as delegated before the subgraph catches up', async () => {
			mockGetTroveBatchManager.mockResolvedValueOnce('0xnewmanager');

			await loadLoans([mockTrove]);

			expect(troves.troves[0]!.isInBatch).toBe(true);
			expect(troves.troves[0]!.batchManager).toBe('0xnewmanager');
		});

		it('reads membership per branch and trove', async () => {
			await loadLoans([batchedTrove]);

			expect(mockGetTroveBatchManager).toHaveBeenCalledWith(0, BigInt(batchedTrove.troveId));
		});

		it('uses the indexed membership before the read lands', async () => {
			mockGetLatestTroveData.mockReturnValue(new Promise(() => {}));
			await loadLoans([batchedTrove], false);

			expect(troves.troves[0]!.isInBatch).toBe(true);
			expect(troves.troves[0]!.batchManager).toBe('0xbatchmanager');
		});

		it('keeps the indexed membership when the read fails', async () => {
			mockGetTroveBatchManager.mockRejectedValueOnce(new Error('rpc down'));

			await loadLoans([batchedTrove]);

			expect(troves.troves[0]!.isInBatch).toBe(true);
			expect(troves.troves[0]!.batchManager).toBe('0xbatchmanager');
		});

		it('clear() drops live membership', async () => {
			await loadLoans([batchedTrove]);

			leave();

			expect(troves.reads).toEqual({});
		});
	});

	// The subgraph is the index of which loans exist and runs behind the chain.
	// A loan opened a minute ago was missing from its answer, and the
	// dashboard said "You don't have any positions yet" with an Open button
	describe('loans the subgraph lacks', () => {
		const unindexedTrove: Trove = { ...mockTrove, id: '0:777', troveId: '777' };
		const found = (rows: Trove[], missing = 0) => ({ rows, reads: [], missing });

		it('adds the loans the chain holds that the subgraph hasn’t indexed', async () => {
			vi.mocked(graphQuery).mockResolvedValueOnce({ troves: [mockTrove] });
			mockFindUnindexed.mockResolvedValue(found([unindexedTrove]));

			list('0xabc123');
			await settled();

			expect(mockFindUnindexed).toHaveBeenCalledWith('0xabc123', [mockTrove], []);
			expect(troves.troves.map((t) => t.troveId)).toEqual([mockTrove.troveId, '777']);
			expect(troves.source).toBe('subgraph');
			expect(troves.unindexedCount).toBe(1);
			expect(troves.unlistedCount).toBe(0);
		});

		it('counts the loans that nothing lists', async () => {
			vi.mocked(graphQuery).mockResolvedValueOnce({ troves: [mockTrove] });
			mockFindUnindexed.mockResolvedValue(found([], 2));

			list('0xabc123');
			await settled();

			expect(troves.troves).toHaveLength(1);
			expect(troves.unindexedCount).toBe(0);
			expect(troves.unlistedCount).toBe(2);
		});

		// The reads behind the check can take a while: the list must not wait
		it('shows the subgraph’s loans while the chain is checked, and says it is reading until then', async () => {
			vi.mocked(graphQuery).mockResolvedValueOnce({ troves: [mockTrove] });
			let finish!: (value: ReturnType<typeof found>) => void;
			mockFindUnindexed.mockReturnValue(new Promise((resolve) => (finish = resolve)));

			list('0xabc123');
			await vi.waitFor(() => expect(troves.troves).toHaveLength(1));
			expect(troves.reading).toBe(true);
			expect(troves.loading).toBe(false);

			finish(found([unindexedTrove]));
			await settled();

			expect(troves.troves).toHaveLength(2);
			expect(troves.reading).toBe(false);
		});

		// "You don't have any positions yet" is what an empty list says
		it('is loading while the chain is checked for an account the subgraph lists nothing for', async () => {
			vi.mocked(graphQuery).mockResolvedValueOnce({ troves: [] });
			let finish!: (value: ReturnType<typeof found>) => void;
			mockFindUnindexed.mockReturnValue(new Promise((resolve) => (finish = resolve)));

			list('0xabc123');
			await vi.waitFor(() => expect(mockFindUnindexed).toHaveBeenCalled());
			expect(troves.loading).toBe(true);

			finish(found([unindexedTrove]));
			await settled();
			expect(troves.activeTroves).toHaveLength(1);
			expect(troves.loading).toBe(false);
		});

		// It is tried again on its own for as long as it fails: a spinner in
		// place of "no loans" would come and go with each try
		it('does not wait for a check that failed while it is tried again', async () => {
			vi.spyOn(console, 'error').mockImplementation(() => {});
			vi.mocked(graphQuery).mockResolvedValue({ troves: [] });
			mockFindUnindexed.mockRejectedValueOnce(new Error('rpc down'));
			list('0xabc123');
			await settled();
			expect(troves.loading).toBe(false);
			mockFindUnindexed.mockReturnValue(new Promise(() => {}));

			list('0xabc123');
			await settled();

			expect(mockFindUnindexed).toHaveBeenCalledTimes(2);
			expect(troves.reading).toBe(false);
			expect(troves.loading).toBe(false);
		});

		it('keeps them through a refresh while it checks again, and drops them once the subgraph lists them', async () => {
			vi.mocked(graphQuery).mockResolvedValue({ troves: [mockTrove] });
			mockFindUnindexed.mockResolvedValue(found([unindexedTrove]));
			list('0xabc123');
			await settled();

			let finish!: (value: ReturnType<typeof found>) => void;
			mockFindUnindexed.mockReturnValue(new Promise((resolve) => (finish = resolve)));
			list('0xabc123');
			await vi.waitFor(() => expect(mockFindUnindexed).toHaveBeenCalledTimes(2));
			expect(troves.troves.map((t) => t.troveId)).toEqual([mockTrove.troveId, '777']);

			// The subgraph has caught up
			finish(found([]));
			await settled();
			vi.mocked(graphQuery).mockResolvedValue({ troves: [mockTrove, unindexedTrove] });
			mockFindUnindexed.mockResolvedValue(found([]));
			list('0xabc123');
			await settled();

			expect(troves.troves.map((t) => t.troveId)).toEqual([mockTrove.troveId, '777']);
			expect(troves.unindexedCount).toBe(0);
		});

		// The first live read began before the check found the loan, so it
		// cannot have read it
		it('reads the live figures of a loan the chain supplied, though the first live read was still running', async () => {
			vi.mocked(graphQuery).mockResolvedValueOnce({ troves: [mockTrove] });
			mockFindUnindexed.mockResolvedValue(found([unindexedTrove]));
			let release!: () => void;
			const gate = new Promise<void>((resolve) => (release = resolve));
			mockGetLatestTroveData.mockImplementation(async (_branch: number, id: bigint) => {
				if (id === BigInt(mockTrove.troveId)) await gate;
				return latestTroveData(1n, 1n);
			});

			list('0xabc123');
			await vi.waitFor(() => expect(troves.troves).toHaveLength(2));
			await vi.waitFor(() => expect(troves.reading).toBe(false));
			release();

			await vi.waitFor(() => expect(troves.troves.map((t) => t.figures)).toEqual(['live', 'live']));
		});

		// A trove added by id that the subgraph lacks is the check's to count
		// and read: the check is read again for the listing and the troves
		// added, as one is added
		it('checks the chain again with a trove added by id', async () => {
			// What is added stays with its account for the session
			const owner = '0x00000000000000000000000000000000000000dd';
			mockGetLatestTroveData.mockResolvedValue(latestTroveData(10_000n, 5n));
			vi.mocked(graphQuery).mockResolvedValue({ troves: [mockTrove] });
			mockFindUnindexed.mockResolvedValue(found([]));
			list(owner);
			await settled();
			mockFindTroveById.mockResolvedValue({ kind: 'found', branchId: 2, troveId: 0x0123n });

			await troves.addTrove('0x123');
			await settled();

			expect(mockFindUnindexed).toHaveBeenLastCalledWith(
				owner,
				[mockTrove],
				[{ branchId: 2, troveId: 0x0123n }]
			);
		});

		// Two effects ask for the same account's loans at once
		it('checks the chain once for two refreshes of the same account', async () => {
			vi.mocked(graphQuery).mockResolvedValue({ troves: [mockTrove] });
			mockFindUnindexed.mockResolvedValue(found([unindexedTrove]));
			mockGetLatestTroveData.mockResolvedValue(latestTroveData(1n, 1n));
			list('0xabc123');
			await settled();
			await vi.waitFor(() => expect(troves.troves.map((t) => t.figures)).toEqual(['live', 'live']));
			mockFindUnindexed.mockClear();

			list('0xabc123');
			list('0xabc123');
			await settled();

			expect(mockFindUnindexed).toHaveBeenCalledTimes(1);
		});

		it('keeps the loans it found when a later check can’t read the chain', async () => {
			vi.mocked(graphQuery).mockResolvedValue({ troves: [mockTrove] });
			mockFindUnindexed.mockResolvedValueOnce(found([unindexedTrove]));
			list('0xabc123');
			await settled();
			mockFindUnindexed.mockRejectedValueOnce(new Error('rpc down'));

			list('0xabc123');
			await settled();

			expect(troves.troves.map((t) => t.troveId)).toEqual([mockTrove.troveId, '777']);
			expect(troves.unindexedCount).toBe(1);
		});

		// The live read the refresh joins began before the first check found the
		// loan, so it cannot have read it: the loans a failed check leaves shown
		// are read again once it lands, as a check that found them would have
		it('reads the live figures of the loans it found again when a later check can’t read the chain', async () => {
			vi.mocked(graphQuery).mockResolvedValue({ troves: [mockTrove] });
			mockFindUnindexed
				.mockResolvedValueOnce(found([unindexedTrove]))
				.mockRejectedValueOnce(new Error('rpc down'));
			let release!: () => void;
			const gate = new Promise<void>((resolve) => (release = resolve));
			mockGetLatestTroveData.mockImplementation(async (_branch: number, id: bigint) => {
				if (id === BigInt(mockTrove.troveId)) await gate;
				return latestTroveData(1n, 1n);
			});
			list('0xabc123');
			await vi.waitFor(() => expect(troves.troves).toHaveLength(2));
			await vi.waitFor(() => expect(troves.reading).toBe(false));

			list('0xabc123');
			await vi.waitFor(() => expect(mockFindUnindexed).toHaveBeenCalledTimes(2));
			await vi.waitFor(() => expect(troves.reading).toBe(false));
			expect(troves.troves.map((t) => [t.troveId, t.figures])).toEqual([
				[mockTrove.troveId, 'indexed'],
				['777', 'indexed']
			]);
			release();

			await vi.waitFor(() => expect(troves.troves.map((t) => t.figures)).toEqual(['live', 'live']));
		});

		it('leaves the subgraph’s answer as it was when the chain can’t be read', async () => {
			vi.mocked(graphQuery).mockResolvedValueOnce({ troves: [mockTrove] });
			mockFindUnindexed.mockRejectedValue(new Error('rpc down'));

			list('0xabc123');
			await settled();

			expect(troves.troves).toHaveLength(1);
			expect(troves.error).toBe(null);
			expect(troves.unindexedCount).toBe(0);
		});

		it('forgets them for another account and on clear()', async () => {
			vi.mocked(graphQuery).mockResolvedValue({ troves: [mockTrove] });
			mockFindUnindexed.mockResolvedValue(found([unindexedTrove]));
			list('0xabc123');
			await settled();

			mockFindUnindexed.mockResolvedValue(found([]));
			list('0xdef456');
			await settled();
			expect(troves.troves.map((t) => t.troveId)).toEqual([mockTrove.troveId]);

			mockFindUnindexed.mockResolvedValue(found([unindexedTrove]));
			list('0xdef456');
			await settled();
			leave();
			expect(troves.unindexedCount).toBe(0);
		});
	});

	describe('activeTroves', () => {
		it('excludes closed troves', async () => {
			const mockResponse: TrovesByAccountResponse = {
				troves: [mockTrove, mockClosedTrove]
			};
			vi.mocked(graphQuery).mockResolvedValueOnce(mockResponse);

			list('0xabc123');
			await settled();

			expect(troves.troves).toHaveLength(2);
			expect(troves.activeTroves).toHaveLength(1);
			expect(troves.activeTroves[0]!.status).toBe('active');
		});

		it('keeps partially-redeemed troves, which are still open loans', async () => {
			// The subgraph marks a trove `redeemed` on ANY redemption, including a
			// partial one that leaves collateral and debt in place. Treating that
			// as a closure hides a live loan from the dashboard and from the live
			// balance refresh.
			const mockResponse: TrovesByAccountResponse = {
				troves: [mockTrove, mockRedeemedTrove, mockClosedTrove]
			};
			vi.mocked(graphQuery).mockResolvedValueOnce(mockResponse);

			list('0xabc123');
			await settled();

			expect(troves.activeTroves).toHaveLength(2);
			expect(troves.activeTroves.map((t) => t.status).sort()).toEqual(['active', 'redeemed']);
		});

		it('counts the debt of a redeemed trove in the totals', async () => {
			const mockResponse: TrovesByAccountResponse = {
				troves: [mockRedeemedTrove]
			};
			vi.mocked(graphQuery).mockResolvedValueOnce(mockResponse);

			list('0xabc123');
			await settled();

			expect(troves.totalDebt).toBe(BigInt(mockRedeemedTrove.debt));
		});
	});

	describe('totalDebt', () => {
		it('sums debt across all active troves', async () => {
			const trove2 = {
				...mockTrove,
				id: '0x789-0',
				troveId: '99999',
				debt: '5000000000000000000000' // 5,000 BOLD
			};
			const mockResponse: TrovesByAccountResponse = {
				troves: [mockTrove, trove2, mockClosedTrove]
			};
			vi.mocked(graphQuery).mockResolvedValueOnce(mockResponse);

			list('0xabc123');
			await settled();

			// 10,000 + 5,000 = 15,000 BOLD (closed trove excluded)
			expect(troves.totalDebt).toBe(BigInt('15000000000000000000000'));
		});
	});

	describe('clear', () => {
		it('resets all state', async () => {
			const mockResponse: TrovesByAccountResponse = { troves: [mockTrove] };
			vi.mocked(graphQuery).mockResolvedValueOnce(mockResponse);

			list('0xabc123');
			await settled();
			expect(troves.troves).toHaveLength(1);

			leave();

			expect(troves.troves).toEqual([]);
			expect(troves.error).toBe(null);
		});

		it('stops the loading of the fetch it cancels', async () => {
			vi.mocked(graphQuery).mockReturnValueOnce(new Promise(() => {}));
			list('0xabc123');
			expect(troves.loading).toBe(true);

			leave();

			expect(troves.loading).toBe(false);
		});
	});
});

describe('troves: listing from the chain when the subgraph fails', () => {
	const OWNER = '0x00000000000000000000000000000000000000aa';
	const WSTETH_TROVE = 0xabcn;
	const RETH_TROVE = 0x0123n;

	beforeEach(() => {
		vi.clearAllMocks();
		leave();
		vi.mocked(graphQuery).mockRejectedValue(new Error('subgraph unavailable'));
		mockGetTroveStatus.mockResolvedValue(1);
		mockGetTroveBatchManager.mockResolvedValue(null);
		mockGetLatestTroveData.mockResolvedValue(latestTroveData(9000n * 10n ** 18n, 4n * 10n ** 18n));
		mockFindOwnerTroves.mockResolvedValue({
			troves: [{ branchId: 1, troveId: WSTETH_TROVE }],
			missingByBranch: { 0: 0, 1: 0, 2: 2 }
		});
	});

	afterEach(() => {
		leave();
		vi.mocked(graphQuery).mockReset();
	});

	// A chain listing carries the reads its rows were built from: a re-read
	// must make new ones, not hand those back. A watch started once the
	// listing has landed reads at once (nothing young is held), and that read
	// lands first
	it('reads the live figures afresh once a block after a chain listing', async () => {
		list(OWNER);
		await settled();
		expect(troves.activeTroves[0]!.debt).toBe(9000n * 10n ** 18n);

		mockGetLatestTroveData.mockResolvedValue(latestTroveData(7000n * 10n ** 18n, 3n * 10n ** 18n));
		blockTicks.at(-1)!.tick();

		await vi.waitFor(() => expect(troves.activeTroves[0]!.debt).toBe(7000n * 10n ** 18n));
	});

	// The live read was the state object's last say, and a listing whose reads were
	// newer showed the older figures under them
	it('shows a later chain listing over the live figures read before it', async () => {
		list(OWNER);
		await settled();
		mockGetLatestTroveData.mockResolvedValue(latestTroveData(7000n * 10n ** 18n, 3n * 10n ** 18n));
		blockTicks.at(-1)!.tick();
		await vi.waitFor(() => expect(troves.activeTroves[0]!.debt).toBe(7000n * 10n ** 18n));

		mockGetLatestTroveData.mockResolvedValue(latestTroveData(5000n * 10n ** 18n, 3n * 10n ** 18n));
		list(OWNER);
		await settled();

		expect(troves.activeTroves[0]!.debt).toBe(5000n * 10n ** 18n);
	});

	it('reads the loans from the chain again after a transaction', async () => {
		list(OWNER);
		await settled();
		await settled();

		mockGetLatestTroveData.mockResolvedValue(latestTroveData(6000n * 10n ** 18n, 3n * 10n ** 18n));
		await invalidate(['loans']);

		expect(troves.activeTroves[0]!.debt).toBe(6000n * 10n ** 18n);
	});

	// It only set an error, and the account's loans vanished
	it('lists the troves the chain finds, with their live figures, and counts the rest', async () => {
		list(OWNER);
		await settled();

		expect(mockFindOwnerTroves).toHaveBeenCalledWith(OWNER);
		expect(troves.error).toBeNull();
		expect(troves.source).toBe('chain');
		expect(troves.unlistedCount).toBe(2);
		expect(troves.activeTroves).toHaveLength(1);
		const [trove] = troves.activeTroves;
		expect(trove).toMatchObject({
			id: '1:0xabc',
			troveId: '0xabc',
			collateralSymbol: 'WSTETH',
			debt: 9000n * 10n ** 18n,
			deposit: 4n * 10n ** 18n,
			mightBeLeveraged: false
		});
		expect(troves.troves.find((t) => t.collateralIndex === 1 && t.troveId === '0xabc')).toBe(trove);
	});

	// The listing read each trove to build its row; the live figures are those
	// reads, not a second round of them
	it('reads each trove once', async () => {
		list(OWNER);
		await settled();

		expect(mockGetLatestTroveData).toHaveBeenCalledTimes(1);
		expect(troves.activeTroves[0]!.figures).toBe('live');
	});

	it('keeps the first read’s figures when a later live read fails', async () => {
		list(OWNER);
		await settled();
		mockGetLatestTroveData.mockRejectedValue(new Error('RPC unavailable'));

		troves.refreshLive();
		await settled();

		expect(troves.activeTroves[0]!.debt).toBe(9000n * 10n ** 18n);
	});

	it('reads a delegated trove’s batch and flags a zombie', async () => {
		mockGetTroveBatchManager.mockResolvedValue('0x00000000000000000000000000000000000000dd');
		mockGetTroveStatus.mockResolvedValue(4);

		list(OWNER);
		await settled();

		expect(troves.activeTroves[0]).toMatchObject({
			isInBatch: true,
			batchManager: '0x00000000000000000000000000000000000000dd',
			interestRate: 50000000000000000n,
			isZombie: true
		});
	});

	it('counts a trove it found but couldn’t read as unlisted', async () => {
		mockFindOwnerTroves.mockResolvedValue({
			troves: [
				{ branchId: 1, troveId: WSTETH_TROVE },
				{ branchId: 2, troveId: RETH_TROVE }
			],
			missingByBranch: { 0: 0, 1: 0, 2: 0 }
		});
		mockGetLatestTroveData.mockImplementation(async (branchId: number) => {
			if (branchId === 2) throw new Error('RPC unavailable');
			return latestTroveData(9000n * 10n ** 18n, 4n * 10n ** 18n);
		});

		list(OWNER);
		await settled();

		expect(troves.activeTroves.map((t) => t.id)).toEqual(['1:0xabc']);
		expect(troves.unlistedCount).toBe(1);
	});

	it('reports the subgraph error when the chain can’t list them either', async () => {
		mockFindOwnerTroves.mockRejectedValue(new Error('RPC unavailable'));

		list(OWNER);
		await settled();

		expect(troves.error?.message).toBe('subgraph unavailable');
		expect(troves.source).toBe('subgraph');
	});

	it('goes back to the subgraph’s list once it answers', async () => {
		list(OWNER);
		await settled();
		vi.mocked(graphQuery).mockResolvedValueOnce({ troves: [mockTrove] });

		list(OWNER);
		await settled();

		expect(troves.source).toBe('subgraph');
		expect(troves.unlistedCount).toBe(0);
		expect(troves.troves.map((t) => t.id)).toEqual([mockTrove.id]);
	});

	describe('addTrove', () => {
		const found = { kind: 'found', branchId: 2, troveId: RETH_TROVE };
		// What is added stays with its account for the session, so each test
		// has an account of its own
		let accounts = 0;
		let owner: string;
		beforeEach(() => {
			owner = `0x${(++accounts).toString(16).padStart(40, 'c')}`;
		});

		it('adds a trove the borrower holds, and keeps it across a refetch', async () => {
			list(owner);
			await settled();
			mockFindTroveById.mockResolvedValue(found);

			expect(await troves.addTrove('0x123')).toEqual(found);

			expect(mockFindTroveById).toHaveBeenCalledWith('0x123', owner);
			expect(
				troves.troves.find((t) => t.collateralIndex === 2 && t.troveId === '0x123')
			).toMatchObject({ debt: 9000n * 10n ** 18n, figures: 'live', isZombie: false });
			expect(troves.unlistedCount).toBe(1);

			list(owner);
			await settled();
			expect(troves.activeTroves.map((t) => t.id)).toEqual(['1:0xabc', '2:0x123']);
			expect(troves.unlistedCount).toBe(1);
		});

		it.each([
			[{ kind: 'notYours' }],
			[{ kind: 'notFound' }],
			[{ kind: 'closed' }],
			[{ kind: 'invalid' }]
		])('adds nothing for %j', async (lookup) => {
			list(owner);
			await settled();
			mockFindTroveById.mockResolvedValue(lookup);

			expect(await troves.addTrove('0x123')).toEqual(lookup);

			expect(troves.activeTroves.map((t) => t.id)).toEqual(['1:0xabc']);
			expect(troves.unlistedCount).toBe(2);
		});

		it('keeps a trove added by hand for the account it was added for, and shows it to no other', async () => {
			list(owner);
			await settled();
			mockFindTroveById.mockResolvedValue(found);
			await troves.addTrove('0x123');

			list('0x00000000000000000000000000000000000000bb');
			await settled();
			expect(troves.activeTroves.map((t) => t.id)).toEqual(['1:0xabc']);

			list(owner);
			await settled();
			expect(troves.activeTroves.map((t) => t.id)).toEqual(['1:0xabc', '2:0x123']);
		});
	});
});

describe('GraphQL integration', () => {
	it('isSubgraphConfigured returns true when URL is set', async () => {
		const { isSubgraphConfigured } = await import('#lib/internals/graphql/index.js');
		expect(isSubgraphConfigured()).toBe(true);
	});

	describe('invalidation', () => {
		beforeEach(() => {
			leave();
			mockGetLatestTroveData.mockReset();
		});

		it('reads the loans from the chain again when a transaction changes them', async () => {
			mockGetLatestTroveData.mockResolvedValue(latestTroveData(10_000n, 5n));
			await loadLoans([mockTrove]);

			mockGetLatestTroveData.mockResolvedValue(latestTroveData(7_000n, 5n));
			await invalidate(['loans']);

			expect(troves.troves[0]!.debt).toBe(7_000n);
		});

		// The subgraph's listing, and a walk of the chain for what it lacks
		it('lists the loans and checks the chain once while a page shows them, however many blocks pass', async () => {
			const onTheBeatBefore = blockTicks.length;
			mockGetLatestTroveData.mockResolvedValue(latestTroveData(10_000n, 5n));
			await loadLoans([mockTrove]);
			const [listings, checks] = [
				vi.mocked(graphQuery).mock.calls.length,
				mockFindUnindexed.mock.calls.length
			];
			expect(listings).toBe(1);
			expect(checks).toBe(1);
			mockGetLatestTroveData.mockClear();

			for (let block = 0; block < 3; block++) {
				for (const { tick } of blockTicks.slice(onTheBeatBefore)) tick();
				await settled();
			}

			// The live figures follow the block; the listing and the check do not
			expect(mockGetLatestTroveData).toHaveBeenCalled();
			expect(vi.mocked(graphQuery).mock.calls.length).toBe(listings);
			expect(mockFindUnindexed.mock.calls.length).toBe(checks);
		});

		// A request to the subgraph and a walk of the chain: not for a
		// transaction that leaves the loans as they were
		it('sends the listing once, and checks the chain once, as the page comes to show the loans', async () => {
			mockGetLatestTroveData.mockResolvedValue(latestTroveData(10_000n, 5n));
			await loadLoans([mockTrove]);

			expect(graphQuery).toHaveBeenCalledTimes(1);
			expect(mockFindUnindexed).toHaveBeenCalledTimes(1);
		});

		// As the app shows them: the banner that says whether the listing
		// failed first, and the loans a turn later, while the listing is on its
		// way. A check that asked for the listing as it is now replaced that
		// read, and the subgraph was asked twice on every connect
		it('sends the listing once when the loans come to be shown while it is being read', async () => {
			mockGetLatestTroveData.mockResolvedValue(latestTroveData(10_000n, 5n));
			let answer!: (value: { troves: Trove[] }) => void;
			vi.mocked(graphQuery)
				.mockImplementationOnce(() => new Promise((resolve) => (answer = resolve)))
				.mockResolvedValue({ troves: [mockTrove] });
			connect(BORROWER);
			const leaveBanner = show(() => troves.error);
			await new Promise((resolve) => setTimeout(resolve, 0));
			const leaveLoans = show(() => [troves.troves, troves.loading]);
			answer({ troves: [mockTrove] });
			await settled();

			expect(graphQuery).toHaveBeenCalledTimes(1);
			expect(mockFindUnindexed).toHaveBeenCalledTimes(1);
			leaveLoans();
			leaveBanner();
		});

		// Checked against the listing from before it, the loan a transaction
		// opened would send the check walking the chain for it
		it('lists the loans again after a transaction that changes them, and after no other, and checks the chain once, for the listing it brings', async () => {
			mockGetLatestTroveData.mockResolvedValue(latestTroveData(10_000n, 5n));
			await loadLoans([mockTrove]);
			const [listings, checks] = [
				vi.mocked(graphQuery).mock.calls.length,
				mockFindUnindexed.mock.calls.length
			];

			await invalidate(['earn', 'balances', 'stake']);
			await settled();
			expect(vi.mocked(graphQuery).mock.calls.length).toBe(listings);
			expect(mockFindUnindexed.mock.calls.length).toBe(checks);

			const opened: Trove = { ...mockTrove, id: '0x123-1', troveId: '67890' };
			vi.mocked(graphQuery).mockResolvedValueOnce({ troves: [mockTrove, opened] });
			await invalidate(['loans']);
			await settled();
			expect(vi.mocked(graphQuery).mock.calls.length).toBe(listings + 1);
			expect(mockFindUnindexed.mock.calls.slice(checks)).toEqual([
				[BORROWER, [mockTrove, opened], []]
			]);
		});

		// A page that shows whether the listing failed, and no loans: the
		// check is not shown, and the listing is read all the same
		it('lists the loans again after a transaction that changes them, with only the listing shown', async () => {
			connect(BORROWER);
			vi.mocked(graphQuery).mockResolvedValue({ troves: [] });
			const leaveIt = show(() => troves.error);
			await settled();
			const listings = vi.mocked(graphQuery).mock.calls.length;
			expect(listings).toBe(1);
			expect(mockFindUnindexed).not.toHaveBeenCalled();

			await invalidate(['loans']);
			await settled();

			expect(vi.mocked(graphQuery).mock.calls.length).toBe(listings + 1);
			leaveIt();
		});

		it('reads the live figures again after a transaction of any kind', async () => {
			mockGetLatestTroveData.mockResolvedValue(latestTroveData(10_000n, 5n));
			await loadLoans([mockTrove]);
			mockGetLatestTroveData.mockClear();

			await invalidate(['earn', 'balances']);

			expect(mockGetLatestTroveData).toHaveBeenCalled();
		});
	});
});

import { describe, it, expect, beforeEach, vi, afterEach } from 'vitest';
import { settled } from '../../../mocks/settled.js';

const ACCOUNT_A = '0xAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA';
const ACCOUNT_B = '0xBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB';

function subgraphTrove(troveId: string) {
	return {
		id: `0:${troveId}`,
		troveId,
		borrower: ACCOUNT_A,
		status: 'active',
		debt: '1000000000000000000000',
		deposit: '1000000000000000000',
		interestRate: '55000000000000000',
		createdAt: '1700000000',
		updatedAt: '1700000000',
		mightBeLeveraged: false,
		collateral: { collIndex: 0, token: { symbol: 'ETH' } },
		interestBatch: null
	};
}

let mockGraphQuery: ReturnType<typeof vi.fn>;

// The wallet state object, with an address the state object's sources track: made after
// each reset of the modules, with the Svelte the state object is loaded with
let wallet: { address: string | undefined };
const stops: (() => void)[] = [];

/** The state object, with a page that shows the connected account's loans, as the dashboard does */
async function load() {
	const { troves } = await import('#lib/state/loans/troves.svelte.js');
	const { show } = await import('#lib/web3state/testing.svelte.js');
	const { flushSync } = await import('svelte');
	stops.push(show(() => [troves.troves, troves.error]));
	return {
		troves,
		/** The wallet connects as `account`, switches to it, or (undefined) disconnects */
		connect(account: string | undefined) {
			wallet.address = account;
			flushSync();
		}
	};
}

describe('troves: account switching', () => {
	beforeEach(async () => {
		vi.clearAllMocks();
		vi.resetModules();
		const { createReactiveState } = await import('../../../mocks/reactiveState.svelte.js');
		wallet = createReactiveState<{ address: string | undefined }>({ address: undefined });
		vi.doMock('#lib/state/account/wallet.svelte.js', () => ({
			wallet: {
				get address() {
					return wallet.address;
				}
			}
		}));

		mockGraphQuery = vi.fn();

		vi.doMock('#lib/internals/graphql/index.js', async (importOriginal) => ({
			...(await importOriginal<typeof import('#lib/internals/graphql/index.js')>()),
			graphQuery: mockGraphQuery
		}));

		// Live reads are exercised elsewhere; refresh kicks one off without
		// awaiting it, so keep it inert here.
		vi.doMock('#lib/internals/troves/troveData.js', async (importOriginal) => ({
			...(await importOriginal<typeof import('#lib/internals/troves/troveData.js')>()),
			getLatestTroveData: vi.fn().mockRejectedValue(new Error('no live data')),
			getTroveStatus: vi.fn().mockRejectedValue(new Error('no live data')),
			getTroveBatchManager: vi.fn().mockRejectedValue(new Error('no live data'))
		}));

		vi.doMock('#lib/state/protocol/prices.svelte.js', () => ({
			prices: { getRawPrice: () => undefined }
		}));

		// The chain-only listing a subgraph failure falls back on fails too
		vi.doMock('#lib/internals/troves/chainIndex.js', () => ({
			findOwnerTroves: vi.fn().mockRejectedValue(new Error('RPC unavailable'))
		}));
		// And the chain has no loans the subgraph lacks
		vi.doMock('#lib/internals/troves/unindexed.js', () => ({
			findUnindexed: vi.fn().mockResolvedValue({ rows: [], reads: [], missing: 0 })
		}));
	});

	afterEach(() => {
		stops.splice(0).forEach((stop) => stop());
		vi.doUnmock('#lib/state/account/wallet.svelte.js');
		vi.doUnmock('#lib/internals/graphql/index.js');
		vi.doUnmock('#lib/internals/troves/troveData.js');
		vi.doUnmock('#lib/state/protocol/prices.svelte.js');
		vi.doUnmock('#lib/internals/troves/chainIndex.js');
		vi.doUnmock('#lib/internals/troves/unindexed.js');
	});

	it("drops the previous account's troves before the new query resolves", async () => {
		const { troves, connect } = await load();

		mockGraphQuery.mockResolvedValueOnce({ troves: [subgraphTrove('111')] });
		connect(ACCOUNT_A);
		await settled();
		expect(troves.troves).toHaveLength(1);

		// B's query is still in flight — A's loan must already be gone, because
		// the loan page would otherwise pair B's signer with A's troveId.
		let resolveB: (value: unknown) => void = () => {};
		mockGraphQuery.mockReturnValueOnce(
			new Promise((resolve) => {
				resolveB = resolve;
			})
		);
		connect(ACCOUNT_B);

		expect(troves.troves).toHaveLength(0);

		resolveB({ troves: [subgraphTrove('222')] });
		await settled();
		expect(troves.troves.map((t) => t.troveId)).toEqual(['222']);
	});

	it("leaves no troves behind when the new account's fetch fails", async () => {
		const { troves, connect } = await load();

		mockGraphQuery.mockResolvedValueOnce({ troves: [subgraphTrove('111')] });
		connect(ACCOUNT_A);
		await settled();
		expect(troves.troves).toHaveLength(1);

		mockGraphQuery.mockRejectedValueOnce(new Error('subgraph down'));
		connect(ACCOUNT_B);
		await settled();

		// The old failure mode: error set, previous account's loan still on screen
		// and still submittable, indefinitely.
		expect(troves.error).toBeInstanceOf(Error);
		expect(troves.troves).toHaveLength(0);
	});

	it('does not blank a rendered position when refetching the same account', async () => {
		const { troves, connect } = await load();

		mockGraphQuery.mockResolvedValueOnce({ troves: [subgraphTrove('111')] });
		connect(ACCOUNT_A);
		await settled();

		let resolveAgain: (value: unknown) => void = () => {};
		mockGraphQuery.mockReturnValueOnce(
			new Promise((resolve) => {
				resolveAgain = resolve;
			})
		);
		// The same account in another case, and the page's Retry
		connect(ACCOUNT_A.toLowerCase());
		troves.refresh();

		expect(troves.troves).toHaveLength(1);

		resolveAgain({ troves: [subgraphTrove('111')] });
		await settled();
		expect(troves.troves).toHaveLength(1);
	});

	it('shows none once the wallet disconnects, and the account’s own again when it comes back', async () => {
		const { troves, connect } = await load();

		mockGraphQuery.mockResolvedValue({ troves: [subgraphTrove('111')] });
		connect(ACCOUNT_A);
		await settled();
		connect(undefined);
		expect(troves.troves).toHaveLength(0);

		connect(ACCOUNT_A);
		expect(troves.troves).toHaveLength(1);
		await settled();
		expect(mockGraphQuery).toHaveBeenCalledTimes(2);
	});
});

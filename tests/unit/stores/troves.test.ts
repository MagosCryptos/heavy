import { describe, it, expect, beforeEach, vi, afterEach } from 'vitest';
import { settled } from '../../mocks/settled.js';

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

describe('TrovesStore account switching', () => {
	beforeEach(() => {
		vi.clearAllMocks();
		vi.resetModules();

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

		vi.doMock('#lib/stores/protocol/prices.svelte.js', () => ({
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
		vi.doUnmock('#lib/internals/graphql/index.js');
		vi.doUnmock('#lib/internals/troves/troveData.js');
		vi.doUnmock('#lib/stores/protocol/prices.svelte.js');
		vi.doUnmock('#lib/internals/troves/chainIndex.js');
		vi.doUnmock('#lib/internals/troves/unindexed.js');
	});

	it("drops the previous account's troves before the new query resolves", async () => {
		const { troves } = await import('#lib/stores/account/troves.svelte.js');

		mockGraphQuery.mockResolvedValueOnce({ troves: [subgraphTrove('111')] });
		troves.refresh(ACCOUNT_A);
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
		troves.refresh(ACCOUNT_B);

		expect(troves.troves).toHaveLength(0);

		resolveB({ troves: [subgraphTrove('222')] });
		await settled();
		expect(troves.troves.map((t) => t.troveId)).toEqual(['222']);
	});

	it("leaves no troves behind when the new account's fetch fails", async () => {
		const { troves } = await import('#lib/stores/account/troves.svelte.js');

		mockGraphQuery.mockResolvedValueOnce({ troves: [subgraphTrove('111')] });
		troves.refresh(ACCOUNT_A);
		await settled();
		expect(troves.troves).toHaveLength(1);

		mockGraphQuery.mockRejectedValueOnce(new Error('subgraph down'));
		troves.refresh(ACCOUNT_B);
		await settled();

		// The old failure mode: error set, previous account's loan still on screen
		// and still submittable, indefinitely.
		expect(troves.error).toBeInstanceOf(Error);
		expect(troves.troves).toHaveLength(0);
	});

	it('does not blank a rendered position when refetching the same account', async () => {
		const { troves } = await import('#lib/stores/account/troves.svelte.js');

		mockGraphQuery.mockResolvedValueOnce({ troves: [subgraphTrove('111')] });
		troves.refresh(ACCOUNT_A);
		await settled();

		let resolveAgain: (value: unknown) => void = () => {};
		mockGraphQuery.mockReturnValueOnce(
			new Promise((resolve) => {
				resolveAgain = resolve;
			})
		);
		troves.refresh(ACCOUNT_A.toLowerCase());

		expect(troves.troves).toHaveLength(1);

		resolveAgain({ troves: [subgraphTrove('111')] });
		await settled();
		expect(troves.troves).toHaveLength(1);
	});

	it('clear() forgets the borrower, so the next refresh starts empty', async () => {
		const { troves } = await import('#lib/stores/account/troves.svelte.js');

		mockGraphQuery.mockResolvedValueOnce({ troves: [subgraphTrove('111')] });
		troves.refresh(ACCOUNT_A);
		await settled();
		troves.clear();
		expect(troves.troves).toHaveLength(0);

		mockGraphQuery.mockResolvedValueOnce({ troves: [subgraphTrove('111')] });
		troves.refresh(ACCOUNT_A);
		await settled();
		expect(troves.troves).toHaveLength(1);
	});
});

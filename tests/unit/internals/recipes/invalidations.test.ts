import { describe, it, expect, vi } from 'vitest';
import { readFileSync } from 'fs';
import type { TxRequest } from '#lib/internals/recipes/types.js';
import type { DataTag } from '#lib/types/index.js';
import { sources } from '../../architecture/sources.js';
import { testClient } from 'web3state-svelte/testing/stand-ins';

vi.mock('viem/actions', async (importOriginal) => ({
	...(await importOriginal<typeof import('viem/actions')>()),
	waitForTransactionReceipt: vi.fn(),
	readContract: vi.fn(),
	simulateContract: vi.fn(),
	getBlockNumber: vi.fn()
}));
vi.mock('@wagmi/core', () => ({
	writeContract: vi.fn()
}));

vi.mock('#lib/internals/web3/index.js', async () => {
	const { placeholderContracts } = await import('../../../mocks/realAbis.js');
	return {
		CHAIN_CONFIG: { id: 1, name: 'Ethereum' },
		wagmiConfig: { chains: [], getClient: () => testClient },
		getBranch: (branchId: number) => ({ symbol: ['ETH', 'WSTETH', 'RETH'][branchId] }),
		...placeholderContracts()
	};
});

const recipes = (await import('#lib/internals/recipes/index.js')) as unknown as Record<
	string,
	{ invalidates: readonly DataTag[] }
>;

// What each kind of request changes of the data a value waits to be told of
// (`invalidatedBy`), being too costly to read after every transaction. A
// recipe that leaves one out leaves that figure on screen as it was before the
// transaction, until the page is loaded again. What else it changes is read
// after any transaction, whatever it names, so nothing is asked of it here.
const CHANGES: Record<TxRequest['recipeId'], DataTag[]> = {
	// The listing of the account's loans, and the debt at each interest rate
	openBorrow: ['loans', 'branches'],
	openLeverage: ['loans', 'branches'],
	adjustTrove: ['loans', 'branches'],
	adjustInterestRate: ['loans', 'branches'],
	setBatchManager: ['loans', 'branches'],
	switchBatchManager: ['loans', 'branches'],
	removeFromBatch: ['loans', 'branches'],
	updateLeverage: ['loans', 'branches'],
	closeLeverage: ['loans', 'branches'],
	closeTrove: ['loans', 'branches'],
	// The loans redeemed against can be the account's own
	redeemBold: ['loans', 'branches'],
	urgentRedemption: ['loans', 'branches'],

	// All staked LQTY, and what can be claimed for the votes cast
	stakeLqty: ['stake'],
	unstakeLqty: ['stake'],
	allocateVotingPower: ['stake'],
	claimBribes: ['stake'],

	// The account's positions on Legacy
	legacyCloseTrove: ['legacy'],
	legacyEarnWithdraw: ['legacy'],
	legacyUnstake: ['legacy'],

	claimStakingRewards: [],
	claimCollateralSurplus: [],
	earnDeposit: [],
	earnWithdraw: [],
	earnClaim: [],
	earnClaimColl: [],
	earnCompound: [],
	sboldDeposit: [],
	sboldRedeem: []
};

describe('what a recipe says it changes', () => {
	it.each(Object.entries(CHANGES).filter(([, tags]) => tags.length > 0))(
		'%s names what a value waits for: %j',
		(recipeId, tags) => {
			expect(recipes[`${recipeId}Recipe`]!.invalidates).toEqual(expect.arrayContaining(tags));
		}
	);

	// A tag a value comes to name asks the table which recipes change it
	it('is asked for each tag that a value names, and for no other', () => {
		const named = sources('src/lib')
			.flatMap((file) => [
				...readFileSync(file, 'utf8').matchAll(/invalidatedBy:\s*(\[[^\]]*\]|'\w+')/g)
			])
			.flatMap(([, given]) => [...given!.matchAll(/\w+/g)].map(([tag]) => tag));

		expect([...new Set(named)].sort()).toEqual([...new Set(Object.values(CHANGES).flat())].sort());
	});
});

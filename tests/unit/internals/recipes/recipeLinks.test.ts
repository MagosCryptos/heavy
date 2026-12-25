import { describe, it, expect, vi } from 'vitest';
import type { RecipeLink, TxRequest } from '#lib/internals/recipes/types.js';
import { testClient } from 'web3state-svelte/testing/stand-ins';

/**
 * Where each flow's back and success buttons go (backlog N38). The `Path` type
 * keeps a link to a route that doesn't exist from compiling, but it can't tell
 * that `earn/eth/` is the pool page of a branch the build has, or that a link
 * to a loan carries the loan the request acts on; a bare `loan/` link once
 * opened whichever loan the account listed first.
 *
 * Every flow gets a request below, typed so that a new flow without one fails
 * `bun run check`, and the links are read off the real definition.
 */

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

const flows = await import('#lib/internals/recipes/index.js');

const account = '0x1234567890123456789012345678901234567890' as const;
const initiative = '0x2222222222222222222222222222222222222222' as const;
const manager = '0x3333333333333333333333333333333333333333' as const;
const amount = 10n ** 18n;
const loan = { branchId: 2, troveId: '42' } as const;

// One request per flow, keyed by its recipeId
const requests = {
	openBorrow: {
		recipeId: 'openBorrow',
		account,
		branchId: 1,
		collateralAmount: amount,
		borrowAmount: amount,
		interestRate: amount / 20n,
		maxUpfrontFee: amount
	},
	adjustTrove: {
		recipeId: 'adjustTrove',
		account,
		...loan,
		collateralChange: amount,
		debtChange: 0n,
		maxUpfrontFee: amount
	},
	closeTrove: { recipeId: 'closeTrove', account, ...loan },
	earnDeposit: { recipeId: 'earnDeposit', account, branchId: 1, amount },
	earnWithdraw: { recipeId: 'earnWithdraw', account, branchId: 1, amount, claimRewards: true },
	earnClaim: { recipeId: 'earnClaim', account, branchId: 2 },
	earnCompound: { recipeId: 'earnCompound', account, branchId: 0 },
	earnClaimColl: { recipeId: 'earnClaimColl', account, branchId: 1 },
	stakeLqty: { recipeId: 'stakeLqty', account, amount },
	unstakeLqty: { recipeId: 'unstakeLqty', account, amount },
	claimStakingRewards: { recipeId: 'claimStakingRewards', account },
	redeemBold: {
		recipeId: 'redeemBold',
		account,
		amount,
		maxIterationsPerCollateral: 10,
		feePct: 0n,
		collRedeemed: [0n, 0n, 0n],
		slippageTolerance: 0n
	},
	urgentRedemption: {
		recipeId: 'urgentRedemption',
		account,
		branchId: 1,
		boldAmount: amount,
		troveIds: [1n],
		minCollateral: 0n
	},
	adjustInterestRate: {
		recipeId: 'adjustInterestRate',
		account,
		...loan,
		newInterestRate: amount / 20n,
		shownFee: 0n
	},
	openLeverage: {
		recipeId: 'openLeverage',
		account,
		branchId: 2,
		collateralAmount: amount,
		flashLoanAmount: amount,
		boldAmount: amount,
		interestRate: amount / 20n,
		maxUpfrontFee: amount
	},
	updateLeverage: {
		recipeId: 'updateLeverage',
		account,
		...loan,
		flashLoanAmount: amount,
		direction: 'up',
		boldAmount: amount,
		maxUpfrontFee: amount
	},
	closeLeverage: {
		recipeId: 'closeLeverage',
		account,
		...loan,
		flashLoanAmount: amount,
		boldAmount: amount,
		minCollateralAmount: 0n
	},
	setBatchManager: {
		recipeId: 'setBatchManager',
		account,
		...loan,
		batchManager: manager,
		shownFee: 0n
	},
	switchBatchManager: {
		recipeId: 'switchBatchManager',
		account,
		...loan,
		newBatchManager: manager,
		currentInterestRate: 0n,
		newInterestRate: 0n,
		shownFee: 0n
	},
	removeFromBatch: {
		recipeId: 'removeFromBatch',
		account,
		...loan,
		newInterestRate: amount / 20n,
		shownFee: 0n
	},
	allocateVotingPower: {
		recipeId: 'allocateVotingPower',
		account,
		initiativesToReset: [],
		allocations: [{ initiative, vote: 'for', amount }]
	},
	claimBribes: { recipeId: 'claimBribes', account, claims: [] },
	claimCollateralSurplus: { recipeId: 'claimCollateralSurplus', account, branchId: 1 },
	sboldDeposit: { recipeId: 'sboldDeposit', account, boldAmount: amount, expectedSbold: amount },
	sboldRedeem: { recipeId: 'sboldRedeem', account, sboldAmount: amount, expectedBold: amount },
	legacyCloseTrove: { recipeId: 'legacyCloseTrove', account, branchId: 1, troveId: '42' },
	legacyEarnWithdraw: { recipeId: 'legacyEarnWithdraw', account, branchIds: [1] },
	legacyUnstake: { recipeId: 'legacyUnstake', account }
} as const satisfies { [R in TxRequest as R['recipeId']]: R };

type FlowId = keyof typeof requests;

type Link = (request: never) => RecipeLink;
interface Definition {
	getBackLink?: Link;
	getSuccessLink?: Link;
}

// openBorrow -> openBorrowRecipe
const flowName = (recipeId: string) => `${recipeId}Recipe`;

function definitionOf(recipeId: FlowId): Definition {
	const definition = (flows as unknown as Record<string, Definition | undefined>)[
		flowName(recipeId)
	];
	if (!definition) throw new Error(`${flowName(recipeId)} is not exported by flows/index.ts`);
	return definition;
}

// The pages the build has: 'loan/colldebt/' and 'earn/[pool]/' from the files under src/routes
const pages = Object.keys(import.meta.glob('/src/routes/**/+page.svelte')).map((file) =>
	file.replace('/src/routes/', '').replace('+page.svelte', '')
);
// What a [collateral] or [pool] segment may be: each +page.ts lists the branches' symbols
const branchSegments = ['eth', 'wsteth', 'reth'];

function pageOf(path: string): string | undefined {
	const segments = (path === '/' ? '' : path).split('/');
	return pages.find((page) => {
		const pageSegments = page.split('/');
		return (
			pageSegments.length === segments.length &&
			pageSegments.every((segment, i) =>
				segment.startsWith('[') ? branchSegments.includes(segments[i]!) : segment === segments[i]
			)
		);
	});
}

const flowIds = Object.keys(requests) as FlowId[];
const links = flowIds.flatMap((recipeId) => {
	const definition = definitionOf(recipeId);
	return (['getBackLink', 'getSuccessLink'] as const).map((which) => ({
		recipeId,
		which,
		link: definition[which]?.(requests[recipeId] as never)
	}));
});

describe('flow links', () => {
	it('has a request for each flow the flows barrel defines', () => {
		const defined = Object.keys(flows)
			.filter((name) => name.endsWith('Recipe'))
			.sort();

		expect(flowIds.map(flowName).sort()).toEqual(defined);
	});

	it.each(links)('$recipeId $which exists', ({ link }) => {
		expect(link).toBeDefined();
		expect(link!.label.trim()).not.toBe('');
	});

	it.each(links)('$recipeId $which is a page the build has', ({ link }) => {
		expect(pageOf(link!.path), `${link!.path} is not a page`).toBeDefined();
	});

	// The pages for a loan read the trove from these params
	it.each(links.filter(({ link }) => link!.path.startsWith('loan/')))(
		'$recipeId $which names the loan the request acts on',
		({ recipeId, link }) => {
			const request = requests[recipeId] as unknown as { branchId: number; troveId: string };

			expect(link!.search).toBe(`?coll=${request.branchId}&trove=${request.troveId}`);
		}
	);

	it('sends a branch flow back to its own branch page', () => {
		const back = (recipeId: FlowId) =>
			links.find((l) => l.recipeId === recipeId && l.which === 'getBackLink')!.link!.path;

		expect(back('openBorrow')).toBe('borrow/wsteth/');
		expect(back('openLeverage')).toBe('multiply/reth/');
		expect(back('earnDeposit')).toBe('earn/wsteth/');
		expect(back('earnClaim')).toBe('earn/reth/');
	});
});

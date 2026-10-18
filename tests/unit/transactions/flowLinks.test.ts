import { describe, it, expect, vi } from 'vitest';
import type { TxFlowLink, TxRequest } from '#lib/transactions/types.js';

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

vi.mock('@wagmi/core', () => ({
	readContract: vi.fn(),
	writeContract: vi.fn(),
	simulateContract: vi.fn(),
	getBlockNumber: vi.fn(),
	waitForTransactionReceipt: vi.fn()
}));

vi.mock('#lib/web3/index.js', async () => {
	const { placeholderContracts } = await import('../../mocks/realAbis.js');
	return {
		CHAIN_CONFIG: { id: 1, name: 'Ethereum' },
		wagmiConfig: {},
		getBranch: (branchId: number) => ({ symbol: ['ETH', 'WSTETH', 'RETH'][branchId] }),
		...placeholderContracts()
	};
});

const flows = await import('#lib/transactions/flows/index.js');

const account = '0x1234567890123456789012345678901234567890' as const;
const initiative = '0x2222222222222222222222222222222222222222' as const;
const manager = '0x3333333333333333333333333333333333333333' as const;
const amount = 10n ** 18n;
const loan = { branchId: 2, troveId: '42' } as const;

// One request per flow, keyed by its flowId
const requests = {
	openBorrow: {
		flowId: 'openBorrow',
		account,
		branchId: 1,
		collateralAmount: amount,
		borrowAmount: amount,
		interestRate: amount / 20n,
		maxUpfrontFee: amount
	},
	adjustTrove: {
		flowId: 'adjustTrove',
		account,
		...loan,
		collateralChange: amount,
		debtChange: 0n,
		maxUpfrontFee: amount
	},
	closeTrove: { flowId: 'closeTrove', account, ...loan },
	earnDeposit: { flowId: 'earnDeposit', account, branchId: 1, amount },
	earnWithdraw: { flowId: 'earnWithdraw', account, branchId: 1, amount, claimRewards: true },
	earnClaim: { flowId: 'earnClaim', account, branchId: 2 },
	earnCompound: { flowId: 'earnCompound', account, branchId: 0 },
	earnClaimColl: { flowId: 'earnClaimColl', account, branchId: 1 },
	stakeLqty: { flowId: 'stakeLqty', account, amount },
	unstakeLqty: { flowId: 'unstakeLqty', account, amount },
	claimStakingRewards: { flowId: 'claimStakingRewards', account },
	redeemBold: {
		flowId: 'redeemBold',
		account,
		amount,
		maxIterationsPerCollateral: 10,
		feePct: 0n,
		collRedeemed: [0n, 0n, 0n],
		slippageTolerance: 0n
	},
	urgentRedemption: {
		flowId: 'urgentRedemption',
		account,
		branchId: 1,
		boldAmount: amount,
		troveIds: [1n],
		minCollateral: 0n
	},
	adjustInterestRate: {
		flowId: 'adjustInterestRate',
		account,
		...loan,
		newInterestRate: amount / 20n
	},
	openLeverage: {
		flowId: 'openLeverage',
		account,
		branchId: 2,
		collateralAmount: amount,
		flashLoanAmount: amount,
		boldAmount: amount,
		interestRate: amount / 20n,
		maxUpfrontFee: amount
	},
	updateLeverage: {
		flowId: 'updateLeverage',
		account,
		...loan,
		flashLoanAmount: amount,
		direction: 'up',
		boldAmount: amount,
		maxUpfrontFee: amount
	},
	closeLeverage: {
		flowId: 'closeLeverage',
		account,
		...loan,
		flashLoanAmount: amount,
		minCollateralAmount: 0n
	},
	setBatchManager: {
		flowId: 'setBatchManager',
		account,
		...loan,
		batchManager: manager,
		minInterestRate: 0n,
		maxInterestRate: amount,
		minInterestRateChangePeriod: 0n
	},
	switchBatchManager: {
		flowId: 'switchBatchManager',
		account,
		...loan,
		newBatchManager: manager,
		currentInterestRate: 0n,
		newInterestRate: 0n
	},
	removeFromBatch: { flowId: 'removeFromBatch', account, ...loan, newInterestRate: amount / 20n },
	allocateVotingPower: {
		flowId: 'allocateVotingPower',
		account,
		initiativesToReset: [],
		initiatives: [initiative],
		votes: [amount],
		vetoes: [0n]
	},
	claimBribes: { flowId: 'claimBribes', account, claims: [] },
	claimCollateralSurplus: { flowId: 'claimCollateralSurplus', account, branchId: 1 },
	sboldDeposit: { flowId: 'sboldDeposit', account, boldAmount: amount, expectedSbold: amount },
	sboldRedeem: { flowId: 'sboldRedeem', account, sboldAmount: amount, expectedBold: amount },
	legacyCloseTrove: { flowId: 'legacyCloseTrove', account, branchId: 1, troveId: '42' },
	legacyEarnWithdraw: { flowId: 'legacyEarnWithdraw', account, branchIds: [1] },
	legacyUnstake: { flowId: 'legacyUnstake', account }
} as const satisfies { [R in TxRequest as R['flowId']]: R };

type FlowId = keyof typeof requests;

interface Definition {
	getBackLink?: (request: never) => TxFlowLink;
	getSuccessLink?: (request: never) => TxFlowLink;
}

// openBorrow -> getOpenBorrowFlowDefinition
function definitionOf(flowId: FlowId): Definition {
	const name = `get${flowId[0]!.toUpperCase()}${flowId.slice(1)}FlowDefinition`;
	const build = (flows as unknown as Record<string, (request: TxRequest) => Definition>)[name];
	if (!build) throw new Error(`${name} is not exported by flows/index.ts`);
	return build(requests[flowId]);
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
const links = flowIds.flatMap((flowId) => {
	const definition = definitionOf(flowId);
	return (['getBackLink', 'getSuccessLink'] as const).map((which) => ({
		flowId,
		which,
		link: definition[which]?.(requests[flowId] as never)
	}));
});

describe('flow links', () => {
	it('has a request for each flow the flows barrel defines', () => {
		const defined = Object.keys(flows)
			.filter((name) => /^get.+FlowDefinition$/.test(name))
			.sort();

		expect(
			flowIds.map((id) => `get${id[0]!.toUpperCase()}${id.slice(1)}FlowDefinition`).sort()
		).toEqual(defined);
	});

	it.each(links)('$flowId $which exists', ({ link }) => {
		expect(link).toBeDefined();
		expect(link!.label.trim()).not.toBe('');
	});

	it.each(links)('$flowId $which is a page the build has', ({ link }) => {
		expect(pageOf(link!.path), `${link!.path} is not a page`).toBeDefined();
	});

	// The pages for a loan read the trove from these params
	it.each(links.filter(({ link }) => link!.path.startsWith('loan/')))(
		'$flowId $which names the loan the request acts on',
		({ flowId, link }) => {
			const request = requests[flowId] as unknown as { branchId: number; troveId: string };

			expect(link!.search).toBe(`?coll=${request.branchId}&trove=${request.troveId}`);
		}
	);

	it('sends a branch flow back to its own branch page', () => {
		const back = (flowId: FlowId) =>
			links.find((l) => l.flowId === flowId && l.which === 'getBackLink')!.link!.path;

		expect(back('openBorrow')).toBe('borrow/wsteth/');
		expect(back('openLeverage')).toBe('multiply/reth/');
		expect(back('earnDeposit')).toBe('earn/wsteth/');
		expect(back('earnClaim')).toBe('earn/reth/');
	});
});

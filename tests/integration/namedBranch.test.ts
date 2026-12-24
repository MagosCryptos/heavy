// What a request names a branch for is done on that branch: every recipe sends
// to the contracts of the branch its request names, every reader handed a
// branch reads that branch's, and neither asks anything of another's. The tests
// of each recipe say what it sends and with what arguments, most of them on the
// ETH branch or without the contract's address, so a withdrawal, a claim, a
// close or a rate change that went to the ETH branch whatever its request said
// passed them all (found by review, 2026-12-20).

import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { zeroAddress } from 'viem';
import type { TxRequest } from '#lib/internals/recipes/types.js';
import type { DefinedRecipe } from '#lib/internals/recipes/defineRecipe.js';
import type { BranchId } from '#lib/types/index.js';
import { emptyCache } from '#lib/web3state/testing.svelte.js';
import {
	branchAbis,
	protocolAbis,
	type BranchContractName,
	type ProtocolContractName
} from '#lib/internals/web3/abis.js';
import { contractAddress } from '../mocks/realAbis.js';
import { tellSending, write } from '../mocks/sending.js';

const ACCOUNT = '0x1234567890123456789012345678901234567890' as const;
const DELEGATE = '0x2222222222222222222222222222222222222222' as const;
const WAD = 10n ** 18n;

interface Call {
	address: string;
	functionName: string;
	args?: readonly unknown[];
}

const calls = vi.hoisted(() => ({ asked: [] as Call[], sent: [] as Call[] }));

// The zapper that opened the loan on the branch a contract is of
const zapperBeside = (address: string) => {
	const branch = BRANCH_IDS.find((id) => address === contractAddress('BorrowerOperations', id))!;
	return contractAddress(branch === 0 ? 'LeverageWETHZapper' : 'LeverageLSTZapper', branch);
};

/** A chain that says yes to whatever is asked of it, and writes down who was asked */
function answer(call: Call): unknown {
	calls.asked.push(call);
	const trove = { entireDebt: 1000n * WAD, entireColl: WAD, annualInterestRate: WAD / 20n };
	switch (call.functionName) {
		case 'ownerOf':
			return ACCOUNT;
		case 'removeManagerReceiverOf':
			return [zapperBeside(call.address), zapperBeside(call.address)];
		case 'addManagerOf':
			return zeroAddress;
		case 'getLatestTroveData':
			return trove;
		case 'getLatestBatchData':
			return { annualInterestRate: WAD / 20n };
		// The loan is active; at the ids of the account's own opens there is none
		case 'getTroveStatus':
			return call.args?.[0] === 42n ? 1 : 0;
		case 'getApproxHint':
			return [7n, 0n, 0n];
		case 'findInsertPosition':
			return [11n, 22n];
		// Two loans on a branch, of which the sorted list holds the first
		case 'getTroveIdsCount':
			return 2n;
		case 'getMultipleSortedTroves':
			return [{ ...trove, id: 0n }];
		case 'getTroveFromTroveIdsArray':
			return call.args?.[0];
		case 'balanceOf':
			return 10n ** 30n;
		// The exchange still fills the swaps below as they were quoted
		case 'quoteExactInput':
		case 'quoteExactOutput':
			return 2000n * WAD;
		default:
			return 0n;
	}
}

vi.mock('@wagmi/core', async () => {
	const { encodingWrite } = await import('../mocks/realAbis.js');
	const { succeeded } = await import('../mocks/wagmiAnswers.js');
	return {
		readContract: async (_config: unknown, call: Call) => answer(call),
		readContracts: async (_config: unknown, { contracts }: { contracts: Call[] }) =>
			succeeded(contracts.map(answer)),
		writeContract: encodingWrite(async (_config: unknown, call: Call) => {
			calls.sent.push(call);
			return `0x${'ab'.repeat(32)}`;
		}),
		simulateContract: vi.fn().mockResolvedValue({ result: undefined, request: {} }),
		getBlockNumber: vi.fn().mockResolvedValue(0n),
		getBlock: vi.fn().mockResolvedValue({ number: 0n, hash: `0x${'01'.repeat(32)}` }),
		getClient: vi.fn()
	};
});

vi.mock('#lib/internals/web3/index.js', async () => {
	const { placeholderContracts } = await import('../mocks/realAbis.js');
	return {
		CHAIN_CONFIG: { id: 1, name: 'Ethereum' },
		wagmiConfig: {},
		...placeholderContracts()
	};
});

const BRANCH_IDS: readonly BranchId[] = [0, 1, 2];
const BRANCH_CONTRACTS = Object.keys(branchAbis) as BranchContractName[];
const PROTOCOL_CONTRACTS = Object.keys(protocolAbis) as ProtocolContractName[];

/** `StabilityPool.withdrawFromSP`: the contract a call is made to, whatever its branch, and the function */
function said({ address, functionName }: Call): string {
	const name =
		PROTOCOL_CONTRACTS.find((contract) => contractAddress(contract) === address) ??
		BRANCH_CONTRACTS.find((contract) =>
			BRANCH_IDS.some((id) => contractAddress(contract, id) === address)
		);
	return `${name}.${functionName}`;
}

/** The branches a call names: by a contract of theirs, called or handed over, or by their index */
function branchesNamed(call: Call): BranchId[] {
	const text = JSON.stringify([call.address, call.args], (_, value: unknown) =>
		typeof value === 'bigint' ? value.toString() : value
	);
	// The two contracts of the protocol's that take the branch as their first argument
	const indexed = ['HintHelpers', 'MultiTroveGetter'].some(
		(contract) => contractAddress(contract) === call.address
	);
	return BRANCH_IDS.filter(
		(id) =>
			(indexed && call.args?.[0] === BigInt(id)) ||
			BRANCH_CONTRACTS.some((contract) => text.includes(contractAddress(contract, id)))
	);
}

/** Every branch named by a call since the test began, read or sent */
const allBranchesNamed = () => [
	...new Set([...calls.asked, ...calls.sent].flatMap((call) => branchesNamed(call)))
];

beforeAll(() => tellSending());

beforeEach(() => {
	emptyCache();
	calls.asked.length = 0;
	calls.sent.length = 0;
});

// The requests that name a branch, but the legacy one, whose contracts are the
// first deployment's
type BranchRequest = Exclude<
	Extract<TxRequest, { branchId: BranchId }>,
	{ recipeId: 'legacyCloseTrove' }
>;
type WithoutBranch<T> = T extends unknown ? Omit<T, 'branchId'> : never;

interface Case {
	request: WithoutBranch<BranchRequest>;
	/** What it sends on the ETH branch, in order */
	eth: string[];
	/** And on wstETH and rETH, where that differs */
	lst?: string[];
}

const loan = { account: ACCOUNT, troveId: '42' };
const open = {
	account: ACCOUNT,
	collateralAmount: WAD,
	interestRate: WAD / 20n,
	maxUpfrontFee: WAD
};
const change = { ...loan, recipeId: 'adjustTrove', maxUpfrontFee: WAD } as const;
const lever = { ...loan, recipeId: 'updateLeverage', flashLoanAmount: WAD } as const;

// One entry per kind of request: one that is missing fails the type check
const CASES: Record<BranchRequest['recipeId'], Case[]> = {
	openBorrow: [
		{
			request: {
				...open,
				recipeId: 'openBorrow',
				borrowAmount: 2000n * WAD,
				batchManager: DELEGATE
			},
			eth: ['LeverageWETHZapper.openTroveWithRawETH'],
			lst: ['CollToken.approve', 'LeverageLSTZapper.openTroveWithRawETH']
		}
	],
	openLeverage: [
		{
			request: { ...open, recipeId: 'openLeverage', flashLoanAmount: WAD, boldAmount: 2000n * WAD },
			eth: ['LeverageWETHZapper.openLeveragedTroveWithRawETH'],
			lst: ['CollToken.approve', 'LeverageLSTZapper.openLeveragedTroveWithRawETH']
		}
	],
	adjustTrove: [
		{
			request: { ...change, collateralChange: WAD, debtChange: -WAD },
			eth: ['BoldToken.approve', 'LeverageWETHZapper.adjustTroveWithRawETH'],
			lst: ['CollToken.approve', 'BorrowerOperations.adjustTrove']
		},
		{
			request: { ...change, collateralChange: -WAD, debtChange: 0n },
			eth: ['LeverageWETHZapper.adjustTroveWithRawETH'],
			lst: ['BorrowerOperations.adjustTrove']
		},
		{
			request: { ...change, collateralChange: 0n, debtChange: -WAD },
			eth: ['BorrowerOperations.adjustTrove']
		}
	],
	closeTrove: [
		{
			request: { ...loan, recipeId: 'closeTrove' },
			eth: ['BoldToken.approve', 'LeverageWETHZapper.closeTroveToRawETH'],
			lst: ['BorrowerOperations.closeTrove']
		}
	],
	closeLeverage: [
		{
			request: {
				...loan,
				recipeId: 'closeLeverage',
				flashLoanAmount: WAD,
				boldAmount: 2000n * WAD,
				minCollateralAmount: WAD
			},
			eth: ['LeverageWETHZapper.closeTroveFromCollateral'],
			lst: ['LeverageLSTZapper.closeTroveFromCollateral']
		}
	],
	updateLeverage: [
		{
			request: { ...lever, direction: 'up', boldAmount: 2000n * WAD, maxUpfrontFee: WAD },
			eth: ['LeverageWETHZapper.leverUpTrove'],
			lst: ['LeverageLSTZapper.leverUpTrove']
		},
		{
			request: { ...lever, direction: 'down', minBoldAmount: 2000n * WAD },
			eth: ['LeverageWETHZapper.leverDownTrove'],
			lst: ['LeverageLSTZapper.leverDownTrove']
		}
	],
	adjustInterestRate: [
		{
			request: {
				...loan,
				recipeId: 'adjustInterestRate',
				newInterestRate: WAD / 10n,
				shownFee: 0n
			},
			eth: ['BorrowerOperations.adjustTroveInterestRate']
		}
	],
	setBatchManager: [
		{
			request: { ...loan, recipeId: 'setBatchManager', batchManager: DELEGATE, shownFee: 0n },
			eth: ['BorrowerOperations.setInterestBatchManager']
		}
	],
	switchBatchManager: [
		{
			request: {
				...loan,
				recipeId: 'switchBatchManager',
				newBatchManager: DELEGATE,
				currentInterestRate: WAD / 20n,
				newInterestRate: WAD / 10n,
				shownFee: 0n
			},
			eth: ['BorrowerOperations.switchBatchManager']
		}
	],
	removeFromBatch: [
		{
			request: { ...loan, recipeId: 'removeFromBatch', newInterestRate: WAD / 10n, shownFee: 0n },
			eth: ['BorrowerOperations.removeFromBatch']
		}
	],
	claimCollateralSurplus: [
		{
			request: { account: ACCOUNT, recipeId: 'claimCollateralSurplus' },
			eth: ['BorrowerOperations.claimCollateral']
		}
	],
	earnDeposit: [
		{
			request: { account: ACCOUNT, recipeId: 'earnDeposit', amount: WAD },
			eth: ['StabilityPool.provideToSP']
		}
	],
	earnWithdraw: [
		{
			request: { account: ACCOUNT, recipeId: 'earnWithdraw', amount: WAD, claimRewards: true },
			eth: ['StabilityPool.withdrawFromSP']
		}
	],
	earnClaim: [
		{
			request: { account: ACCOUNT, recipeId: 'earnClaim' },
			eth: ['StabilityPool.withdrawFromSP']
		}
	],
	earnClaimColl: [
		{
			request: { account: ACCOUNT, recipeId: 'earnClaimColl' },
			eth: ['StabilityPool.claimAllCollGains']
		}
	],
	earnCompound: [
		{
			request: { account: ACCOUNT, recipeId: 'earnCompound' },
			eth: ['StabilityPool.withdrawFromSP']
		}
	],
	urgentRedemption: [
		{
			request: {
				account: ACCOUNT,
				recipeId: 'urgentRedemption',
				boldAmount: WAD,
				troveIds: [42n],
				minCollateral: 1n
			},
			eth: ['TroveManager.urgentRedemption']
		}
	]
};

describe.each(BRANCH_IDS)('on branch %i', (branchId) => {
	it.each(
		Object.values(CASES)
			.flat()
			.map((row) => [row.request.recipeId, row] as const)
	)('%s sends to that branch, and asks nothing of another', async (recipeId, row) => {
		const recipes = await import('#lib/internals/recipes/index.js');
		const recipe = recipes[`${recipeId}Recipe`] as unknown as DefinedRecipe<BranchRequest>;

		const steps = await recipe.getSteps({ ...row.request, branchId } as BranchRequest);
		for (const step of steps) await step.send(write);

		expect(calls.sent.map(said)).toEqual(branchId === 0 ? row.eth : (row.lst ?? row.eth));
		expect(allBranchesNamed()).toEqual([branchId]);
	});

	it.each([
		[
			'an open’s leverage quote',
			async () => {
				const { calculateLeverageParams } = await import('#lib/internals/leverage/quotes.js');
				return calculateLeverageParams(WAD, 2, branchId);
			}
		],
		[
			'a leverage change’s quote',
			async () => {
				const { quoteLeverageChange } = await import('#lib/internals/leverage/quotes.js');
				return quoteLeverageChange('down', WAD, branchId);
			}
		],
		[
			'the loans an urgent redemption can take from',
			async () => {
				const { fetchRedeemableTroves } =
					await import('#lib/internals/redemption/redeemableTroves.js');
				return fetchRedeemableTroves(branchId);
			}
		]
	])('%s is read of that branch alone', async (_what, read) => {
		await read();

		expect(calls.asked.length).toBeGreaterThan(1);
		expect(allBranchesNamed()).toEqual([branchId]);
	});
});

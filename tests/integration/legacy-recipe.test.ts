import { describe, it, expect, beforeEach, vi } from 'vitest';
import { aBlockLater } from '#lib/web3state/testing.svelte.js';
import { decodeFunctionData, getAddress } from 'viem';
import { Governance } from '#lib/internals/abi/index.js';
import { LEGACY } from '../../src/config/legacy.ts';
import type { LegacyCloseState } from '#lib/internals/legacy/positions.js';
import type { LegacyTrove } from '#lib/internals/protocol/rules.js';

/**
 * V2-Legacy flows. Upstream closes every legacy trove through the branch's
 * leverage zapper, which reverts for both legacy ETH troves (their remove
 * manager is another zapper); here a close follows the trove's remove
 * manager (decision P2).
 */

const ACCOUNT = '0x57622d4c4be22ab9ad3Da104dc281d738e6F5b6a' as const;
const OTHER = '0x931433324E6B0b5B04E3460ef3fb3f78dda3c721' as const;
const BO = '0x0B995602B5a797823f92027E8b40c0F2D97Aff1C' as const;
const D929 = '0xd929c1927988625f834b9a39b562018cf6daeda5' as const;
const HASH = `0x${'ab'.repeat(32)}` as const;
const WAD = 10n ** 18n;

let closeState: LegacyCloseState;
let allowance: bigint;
let reads: { status: 'success' | 'failure'; result?: unknown }[];
const writeContract = vi.fn(
	async (_params: Record<string, unknown>, _options?: { minGasHeadroom?: bigint }) => HASH
);

vi.mock('#lib/internals/legacy/positions.js', async (importOriginal) => ({
	...(await importOriginal<typeof import('#lib/internals/legacy/positions.js')>()),
	readLegacyClose: async () => closeState
}));
// The layer's write, as the recipes import it: the rest of the layer is its own
vi.mock('#lib/web3state/index.js', async (importOriginal) => {
	const { encodingLayerWrite } = await import('../mocks/realAbis.js');
	return {
		...(await importOriginal<typeof import('#lib/web3state/index.js')>()),
		writeContract: encodingLayerWrite(
			(params: Record<string, unknown>, options?: { minGasHeadroom?: bigint }) =>
				options === undefined ? writeContract(params) : writeContract(params, options)
		)
	};
});
vi.mock('@wagmi/core', async (importOriginal) => ({
	...(await importOriginal<typeof import('@wagmi/core')>()),
	getBlockNumber: async () => 1n,
	getBlock: async () => ({
		number: 1n,
		hash: '0x0000000000000000000000000000000000000000000000000000000000000001'
	}),
	getClient: () => undefined,
	readContract: async () => allowance,
	readContracts: async () => reads
}));

const flows = await import('#lib/internals/recipes/legacy.js');
const { VOTE_GAS_HEADROOM } = await import('#lib/internals/recipes/governance.js');
const { describeFlowStartError } = await import('#lib/internals/recipes/startError.js');

function trove(extra: Partial<LegacyTrove>): LegacyTrove {
	return {
		branchId: 0,
		troveId: 0xec52n,
		debt: 6n * WAD,
		coll: WAD / 4n,
		status: 4,
		shutDown: false,
		leftOnBranch: 2n,
		close: { kind: 'zapper', zapper: D929 },
		...extra
	};
}

function closing(t: LegacyTrove, extra: Partial<LegacyCloseState> = {}): LegacyCloseState {
	return { trove: t, owner: ACCOUNT, boldBalance: 10n * WAD, borrowerOperations: BO, ...extra };
}

const closeRequest = (branchId: 0 | 1 | 2 = 0) => ({
	recipeId: 'legacyCloseTrove' as const,
	account: ACCOUNT,
	branchId,
	troveId: '0xec52'
});

async function run(steps: { send: () => Promise<unknown> }[]) {
	for (const step of steps) await step.send();
	return writeContract.mock.calls.map(([p]) => p);
}

beforeEach(() => {
	writeContract.mockClear();
	allowance = 0n;
	closeState = closing(trove({}));
});

describe('legacy close', () => {
	it('says which branch the closed loan was on', () => {
		expect(flows.legacyCloseTroveRecipe.getSuccessMessage(closeRequest(0))).toBe(
			'Closed your legacy ETH loan'
		);
		expect(flows.legacyCloseTroveRecipe.getSuccessMessage(closeRequest(1))).toBe(
			'Closed your legacy wstETH loan'
		);
	});

	it('closes through the zapper that is its remove manager, approving legacy BOLD first', async () => {
		const steps = await flows.getLegacyCloseTroveSteps(closeRequest());
		expect(steps.map((s) => s.label)).toEqual(['Approve legacy BOLD', 'Close loan']);

		const [approve, close] = await run(steps);
		expect(approve).toMatchObject({
			address: LEGACY.BOLD_TOKEN,
			functionName: 'approve',
			args: [D929, 6n * WAD + (6n * WAD) / 10n],
			account: ACCOUNT
		});
		expect(close).toMatchObject({
			address: D929,
			functionName: 'closeTroveToRawETH',
			args: [0xec52n],
			account: ACCOUNT
		});
	});

	it('skips the approval when the allowance covers the debt, and needs none without debt', async () => {
		allowance = 7n * WAD;
		expect((await flows.getLegacyCloseTroveSteps(closeRequest())).map((s) => s.id)).toEqual([
			'closeLegacyTrove'
		]);

		allowance = 0n;
		closeState = closing(trove({ debt: 0n }));
		expect((await flows.getLegacyCloseTroveSteps(closeRequest())).map((s) => s.id)).toEqual([
			'closeLegacyTrove'
		]);
	});

	it('closes on BorrowerOperations, with no approval, when it has no remove manager', async () => {
		closeState = closing(trove({ branchId: 1, close: { kind: 'borrowerOperations' } }));

		const steps = await flows.getLegacyCloseTroveSteps(closeRequest(1));
		expect(steps.map((s) => s.label)).toEqual(['Close loan']);
		const [close] = await run(steps);
		expect(close).toMatchObject({ address: BO, functionName: 'closeTrove', args: [0xec52n] });
	});

	it('says an ETH loan closed on BorrowerOperations pays out WETH', async () => {
		closeState = closing(trove({ close: { kind: 'borrowerOperations' } }));

		const [step] = await flows.getLegacyCloseTroveSteps(closeRequest());
		expect(step!.label).toBe('Close loan (collateral as WETH)');
	});

	it('asks for the debt and no more on a branch that has shut down, where interest has stopped', async () => {
		closeState = closing(trove({ shutDown: true }), { boldBalance: 6n * WAD });

		expect((await flows.getLegacyCloseTroveSteps(closeRequest())).map((s) => s.id)).toEqual([
			'approveLegacyBold',
			'closeLegacyTrove'
		]);
	});

	it.each([
		[
			'an unknown remove manager',
			closing(trove({ close: { kind: 'unknownManager', manager: OTHER } })),
			'This loan was opened through a contract this app doesn’t know, so it can’t close it.'
		],
		[
			"a branch's last trove",
			closing(trove({ branchId: 2, close: { kind: 'lastTrove' } })),
			"This is the last loan on the legacy rETH branch, and the legacy protocol never closes a branch's last loan."
		],
		[
			'too little legacy BOLD',
			closing(trove({}), { boldBalance: 5n * WAD }),
			'Closing it repays 6.00 legacy BOLD and the interest until it lands, 0.1% more, and this account has 5.00.'
		],
		// By the block it lands in, interest has taken the debt past it: the
		// approval would be paid for, then the close revert
		[
			'exactly the debt',
			closing(trove({}), { boldBalance: 6n * WAD }),
			'Closing it repays 6.00 legacy BOLD and the interest until it lands, 0.1% more, and this account has 6.00.'
		],
		[
			'too little legacy BOLD on a branch that has shut down',
			closing(trove({ shutDown: true }), { boldBalance: 5n * WAD }),
			'Closing it repays 6.00 legacy BOLD, and this account has 5.00.'
		],
		// Short by a wei, it named the same figure twice
		[
			'legacy BOLD a wei short of the debt',
			closing(trove({ shutDown: true }), { boldBalance: 6n * WAD - 1n }),
			'Closing it repays 6.00 legacy BOLD, and this account has 5.99.'
		],
		[
			'another account’s trove',
			closing(trove({}), { owner: OTHER }),
			'This loan belongs to another account.'
		]
	])('refuses %s, in words, before anything is signed', async (_, state, message) => {
		closeState = state;

		const error = await flows.getLegacyCloseTroveSteps(closeRequest()).catch((e) => e);
		expect(describeFlowStartError(error)).toBe(message);
		expect(writeContract).not.toHaveBeenCalled();
	});
});

describe('legacy Stability Pool withdrawal', () => {
	const ok = (result: bigint) => ({ status: 'success' as const, result });

	/** What is read of one pool: the deposit, its two gains, the stash and the deposit as recorded */
	const pool = (
		deposit: bigint,
		collGain: bigint,
		yieldGain: bigint,
		stashed = 0n,
		recorded = deposit
	) => [deposit, collGain, yieldGain, stashed, recorded].map(ok);

	it('withdraws each remaining deposit with its gains, one pool at a time', async () => {
		// ETH: nothing; wstETH: a deposit; rETH: used up, with gains left
		reads = [
			...pool(0n, 0n, 0n),
			...pool(3648n * WAD, WAD / 100n, 0n),
			...pool(0n, WAD / 50n, 9n * WAD, 0n, 1000n * WAD)
		];

		const steps = await flows.getLegacyEarnWithdrawSteps({
			recipeId: 'legacyEarnWithdraw',
			account: ACCOUNT,
			branchIds: [0, 1, 2]
		});
		expect(steps.map((s) => s.label)).toEqual([
			'Withdraw from the legacy wstETH pool',
			'Withdraw from the legacy rETH pool'
		]);
		const [wsteth, reth] = await run(steps);
		expect(wsteth).toMatchObject({
			address: LEGACY.BRANCHES[1].STABILITY_POOL,
			functionName: 'withdrawFromSP',
			args: [3648n * WAD, true]
		});
		expect(reth).toMatchObject({
			address: LEGACY.BRANCHES[2].STABILITY_POOL,
			functionName: 'withdrawFromSP',
			args: [0n, true]
		});
	});

	// The pool refuses a withdrawal from an account with no recorded deposit and
	// pays its stash out only through claimAllCollGains (simulated on the three
	// legacy pools, 2026-12-20). Nothing called it
	it('claims what an account with no deposit left stashed in a pool', async () => {
		// ETH: a stash and no deposit; wstETH: a deposit with a stash beside it
		reads = [...pool(0n, 0n, 0n, WAD / 8n), ...pool(5n * WAD, 0n, 0n, WAD / 25n)];

		const steps = await flows.getLegacyEarnWithdrawSteps({
			recipeId: 'legacyEarnWithdraw',
			account: ACCOUNT,
			branchIds: [0, 1]
		});
		expect(steps.map((s) => s.label)).toEqual([
			'Claim from the legacy ETH pool',
			'Withdraw from the legacy wstETH pool'
		]);
		const [eth, wsteth] = await run(steps);
		expect(eth).toMatchObject({
			address: LEGACY.BRANCHES[0].STABILITY_POOL,
			functionName: 'claimAllCollGains',
			args: []
		});
		// The withdrawal sweeps the stash with it: one transaction
		expect(wsteth).toMatchObject({ functionName: 'withdrawFromSP', args: [5n * WAD, true] });
	});

	// The deposit as it stands can round to nothing while the recorded one is
	// still there: the pool then takes the withdrawal and refuses the claim
	it('withdraws 0 from a pool whose deposit is used up but still recorded, stash and all', async () => {
		reads = pool(0n, 0n, 0n, WAD / 8n, 1000n * WAD);

		const steps = await flows.getLegacyEarnWithdrawSteps({
			recipeId: 'legacyEarnWithdraw',
			account: ACCOUNT,
			branchIds: [2]
		});
		const [reth] = await run(steps);
		expect(reth).toMatchObject({ functionName: 'withdrawFromSP', args: [0n, true] });
	});

	it('refuses when no deposit or gain is left', async () => {
		reads = pool(0n, 0n, 0n);

		const error = await flows
			.getLegacyEarnWithdrawSteps({
				recipeId: 'legacyEarnWithdraw',
				account: ACCOUNT,
				branchIds: [0]
			})
			.catch((e) => e);
		expect(describeFlowStartError(error)).toBe('There is no legacy deposit left to withdraw.');
	});
});

describe('legacy unstake', () => {
	const unstakeRequest = { recipeId: 'legacyUnstake' as const, account: ACCOUNT };
	const allocation = (vote: bigint, veto = 0n) => ({
		status: 'success' as const,
		result: [vote, 0n, veto, 0n, 1n]
	});

	it('resets the votes and withdraws the whole stake in one multiDelegateCall', async () => {
		reads = [
			{ status: 'success', result: [100n * WAD, 0n, 50n * WAD, 0n] },
			allocation(0n),
			allocation(30n * WAD, 20n * WAD),
			allocation(0n)
		];

		const steps = await flows.getLegacyUnstakeSteps(unstakeRequest);
		expect(steps.map((s) => s.label)).toEqual(['Reset votes and unstake']);
		const [call] = await run(steps);
		expect(call).toMatchObject({ address: LEGACY.GOVERNANCE, functionName: 'multiDelegateCall' });

		const inputs = (call!.args as readonly [readonly `0x${string}`[]])[0];
		expect(inputs.map((data) => decodeFunctionData({ abi: Governance, data }))).toEqual([
			{ functionName: 'resetAllocations', args: [[getAddress(LEGACY.INITIATIVES[1])], true] },
			{ functionName: 'withdrawLQTY', args: [150n * WAD] }
		]);
		// The reset runs the initiatives' hooks: the votes' gas headroom
		expect(writeContract.mock.calls[0]![1]).toEqual({ minGasHeadroom: VOTE_GAS_HEADROOM });
	});

	it('only withdraws a stake without votes', async () => {
		reads = [
			{ status: 'success', result: [100n * WAD, 0n, 0n, 0n] },
			allocation(0n),
			allocation(0n),
			allocation(0n)
		];

		const [step] = await flows.getLegacyUnstakeSteps(unstakeRequest);
		expect(step!.label).toBe('Unstake');
		const [call] = await run([step!]);
		const inputs = (call!.args as readonly [readonly `0x${string}`[]])[0];
		expect(
			inputs.map((data) => decodeFunctionData({ abi: Governance, data }).functionName)
		).toEqual(['withdrawLQTY']);
		expect(writeContract.mock.calls[0]![1]).toEqual({});
	});

	it('refuses when votes sit on an initiative it doesn’t know, or nothing is staked', async () => {
		reads = [
			{ status: 'success', result: [0n, 0n, 80n * WAD, 0n] },
			allocation(30n * WAD),
			allocation(0n),
			allocation(0n)
		];
		let error = await flows.getLegacyUnstakeSteps(unstakeRequest).catch((e) => e);
		expect(describeFlowStartError(error)).toBe(
			'Some of this stake votes on an initiative this app doesn’t know, so it can’t reset the votes to unstake it.'
		);

		// The flow started again: flowContext asks the chain anew for each start
		await aBlockLater();
		reads = [
			{ status: 'success', result: [0n, 0n, 0n, 0n] },
			allocation(0n),
			allocation(0n),
			allocation(0n)
		];
		error = await flows.getLegacyUnstakeSteps(unstakeRequest).catch((e) => e);
		expect(describeFlowStartError(error)).toBe('There is no legacy LQTY left to unstake.');
		expect(writeContract).not.toHaveBeenCalled();
	});
});

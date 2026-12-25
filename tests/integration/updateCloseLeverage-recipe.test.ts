import { describe, it, expect, beforeEach, vi, afterEach } from 'vitest';
import type { WriteContract } from '#lib/web3state/index.js';
import type { UpdateLeverageRequest, CloseLeverageRequest } from '#lib/internals/recipes/types.js';
import { contractAddress, standInWriteContract, placeholderContracts } from '../mocks/realAbis.js';

/**
 * Lever up, lever down and close-from-collateral: the zapper, entrypoint and
 * arguments each sends. These had tests for the ownership and receiver guards
 * only (troveOwnership.test.ts, zapperReceiver.test.ts).
 */

const ACCOUNT = '0x1234567890123456789012345678901234567890' as const;
const TX_HASH = `0x${'ab'.repeat(32)}` as const;
const SYMBOLS = ['ETH', 'WSTETH', 'RETH'];
const TROVE_ID = '0x2a';
const WAD = 10n ** 18n;

let mockReadContract: ReturnType<typeof vi.fn>;
let mockWriteContract: ReturnType<typeof vi.fn>;
// What a step's `send` is handed here in place of the one its transaction would
// hand it: the call, checked against its ABI, goes to the test's mock
let writeContract: WriteContract;
// What the exchange says now of a swap quoted before: the BOLD that buys the
// collateral, and the BOLD that selling it returns
let boldNow: bigint;

const leverUp: UpdateLeverageRequest = {
	recipeId: 'updateLeverage',
	account: ACCOUNT,
	branchId: 0,
	troveId: TROVE_ID,
	direction: 'up',
	flashLoanAmount: 2n * WAD,
	boldAmount: 5000n * WAD,
	maxUpfrontFee: 30n * WAD
};

const leverDown: UpdateLeverageRequest = {
	recipeId: 'updateLeverage',
	account: ACCOUNT,
	branchId: 0,
	troveId: TROVE_ID,
	direction: 'down',
	flashLoanAmount: WAD,
	minBoldAmount: 1900n * WAD
};

const close: CloseLeverageRequest = {
	recipeId: 'closeLeverage',
	account: ACCOUNT,
	branchId: 0,
	troveId: TROVE_ID,
	flashLoanAmount: 3n * WAD,
	boldAmount: 5700n * WAD,
	minCollateralAmount: 7n * WAD
};

describe('Update and close leverage flows', () => {
	beforeEach(async () => {
		vi.resetModules();

		// The trove is the account's, and the branch's leverage zapper is its
		// receiver, as for any trove a zapper opened
		mockReadContract = vi.fn(async (_config, { functionName, address }) => {
			if (functionName === 'ownerOf') return ACCOUNT;
			if (functionName === 'removeManagerReceiverOf') {
				const branch = address.slice(-1);
				const zapper = branch === '0' ? 'LeverageWETHZapper' : 'LeverageLSTZapper';
				return [contractAddress(zapper, Number(branch)), contractAddress(zapper, Number(branch))];
			}
			if (functionName === 'quoteExactOutput' || functionName === 'quoteExactInput') return boldNow;
			throw new Error(`unexpected read: ${functionName}`);
		});
		boldNow = 5000n * WAD;
		mockWriteContract = vi.fn().mockResolvedValue(TX_HASH);
		writeContract = standInWriteContract(mockWriteContract);

		vi.doMock('viem/actions', async (importOriginal) => ({
			...(await importOriginal<typeof import('viem/actions')>()),
			readContract: mockReadContract,
			getBlockNumber: vi.fn().mockResolvedValue(0n),
			getBlock: vi.fn().mockResolvedValue({
				number: 0n,
				hash: '0x0000000000000000000000000000000000000000000000000000000000000001'
			})
		}));

		vi.doMock('#lib/internals/web3/index.js', () => ({
			CHAIN_CONFIG: { id: 1, name: 'Ethereum' },
			wagmiConfig: {},
			getBranch: (branchId: number) => ({ symbol: SYMBOLS[branchId] }),
			...placeholderContracts()
		}));
	});

	afterEach(() => {
		vi.resetModules();
	});

	async function run(request: UpdateLeverageRequest | CloseLeverageRequest) {
		const flows = await import('#lib/internals/recipes/leverage.js');
		const steps =
			request.recipeId === 'closeLeverage'
				? await flows.getCloseLeverageSteps(request)
				: await flows.getUpdateLeverageSteps(request);
		for (const step of steps) await step.send(writeContract);
		return { steps: steps.map((step) => step.id), call: mockWriteContract.mock.calls[0]![0] };
	}

	// The flash loan funds the swap, so no step needs an approval
	it('levers up through the branch zapper in one step, borrowing the quoted BOLD', async () => {
		const { steps, call } = await run(leverUp);

		expect(steps).toEqual(['leverUpTrove']);
		expect(call).toMatchObject({
			address: contractAddress('LeverageWETHZapper', 0),
			account: ACCOUNT,
			functionName: 'leverUpTrove'
		});
		expect(call.args).toEqual([
			{
				troveId: 42n,
				flashLoanAmount: 2n * WAD,
				boldAmount: 5000n * WAD,
				maxUpfrontFee: 30n * WAD
			}
		]);
		expect(call.value).toBeUndefined();
	});

	it('levers up on an LST branch through its LST zapper', async () => {
		const { call } = await run({ ...leverUp, branchId: 2 });

		expect(call.address).toBe(contractAddress('LeverageLSTZapper', 2));
	});

	it('levers down selling the flash-loaned collateral for at least the quoted BOLD', async () => {
		boldNow = 1901n * WAD;
		const { steps, call } = await run({ ...leverDown, branchId: 1 });

		expect(steps).toEqual(['leverDownTrove']);
		expect(call).toMatchObject({
			address: contractAddress('LeverageLSTZapper', 1),
			functionName: 'leverDownTrove'
		});
		expect(call.args).toEqual([{ troveId: 42n, flashLoanAmount: WAD, minBoldAmount: 1900n * WAD }]);
	});

	it('closes from collateral with the flash loan and the collateral floor', async () => {
		boldNow = 5703n * WAD;
		const { steps, call } = await run(close);

		expect(steps).toEqual(['closeLeveragedTrove']);
		expect(call).toMatchObject({
			address: contractAddress('LeverageWETHZapper', 0),
			account: ACCOUNT,
			functionName: 'closeTroveFromCollateral'
		});
		expect(call.args).toEqual([42n, 3n * WAD, 7n * WAD]);
	});

	// The simulation stops a swap the price moved against. One it moved in
	// favour of (a review left open, a tab left hidden) passes, with a bound
	// that much looser than the 0.05% it was quoted with
	it.each([
		['lever up', leverUp, 'quoteExactOutput', [2n * WAD, false], 4970n],
		['lever down', leverDown, 'quoteExactInput', [WAD, true], 1910n],
		['close', close, 'quoteExactInput', [3n * WAD, true], 5730n]
	] as const)(
		'asks the wallet for no %s whose quote the exchange has moved on from',
		async (_, request, functionName, swap, now) => {
			boldNow = now * WAD;

			await expect(run(request)).rejects.toMatchObject({ name: 'Web3TermsMovedError' });

			expect(mockReadContract).toHaveBeenCalledWith(
				expect.anything(),
				expect.objectContaining({ functionName, args: [...swap, contractAddress('CollToken', 0)] })
			);
			expect(mockWriteContract).not.toHaveBeenCalled();
		}
	);

	// Each sends the flash loan and the swap's floor or BOLD as quoted
	it('binds every lever and close step to its quote', async () => {
		const bound = [];
		for (const request of [leverUp, leverDown, close]) {
			const flows = await import('#lib/internals/recipes/leverage.js');
			const steps =
				request.recipeId === 'closeLeverage'
					? await flows.getCloseLeverageSteps(request)
					: await flows.getUpdateLeverageSteps(request);
			bound.push(steps.map((s) => [s.id, s.drops?.includes('quotes') === true]));
		}

		expect(bound).toEqual([
			[['leverUpTrove', true]],
			[['leverDownTrove', true]],
			[['closeLeveragedTrove', true]]
		]);
	});

	it('names the action and links back to the position', async () => {
		const { updateLeverageRecipe, closeLeverageRecipe } =
			await import('#lib/internals/recipes/leverage.js');
		const { recipeTitle } = await import('#lib/internals/recipes/defineRecipe.js');

		const up = { ...leverUp, branchId: 1 } as const;

		expect([
			recipeTitle(updateLeverageRecipe, up),
			recipeTitle(updateLeverageRecipe, leverDown),
			recipeTitle(closeLeverageRecipe, close)
		]).toEqual(['Increase Leverage', 'Decrease Leverage', 'Close Leveraged Position']);
		expect(updateLeverageRecipe.getSuccessMessage(up)).toBe(
			'Successfully increased leverage on WSTETH position'
		);
		expect(updateLeverageRecipe.getBackLink(up).path).toBe('loan/leverage/');
		expect(closeLeverageRecipe.getBackLink(close).path).toBe('loan/close/');
	});
});

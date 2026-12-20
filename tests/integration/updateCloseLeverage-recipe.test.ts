import { describe, it, expect, beforeEach, vi, afterEach } from 'vitest';
import { tellSending } from '../mocks/sending.js';
import type { UpdateLeverageRequest, CloseLeverageRequest } from '#lib/internals/recipes/types.js';
import { contractAddress, encodingWrite, placeholderContracts } from '../mocks/realAbis.js';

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
			throw new Error(`unexpected read: ${functionName}`);
		});
		mockWriteContract = vi.fn().mockResolvedValue(TX_HASH);

		vi.doMock('@wagmi/core', () => ({
			readContract: mockReadContract,
			writeContract: encodingWrite(mockWriteContract),
			simulateContract: vi.fn().mockResolvedValue({ result: undefined, request: {} }),
			getBlockNumber: vi.fn().mockResolvedValue(0n),
			getBlock: vi.fn().mockResolvedValue({
				number: 0n,
				hash: '0x0000000000000000000000000000000000000000000000000000000000000001'
			}),
			getClient: vi.fn()
		}));

		vi.doMock('#lib/internals/web3/index.js', () => ({
			CHAIN_CONFIG: { id: 1, name: 'Ethereum' },
			wagmiConfig: {},
			getBranch: (branchId: number) => ({ symbol: SYMBOLS[branchId] }),
			...placeholderContracts()
		}));
		await tellSending();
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
		for (const step of steps) await step.send();
		return { steps: steps.map((step) => step.id), call: mockWriteContract.mock.calls[0]![1] };
	}

	// The flash loan funds the swap, so no step needs an approval
	it('levers up through the branch zapper in one step, borrowing the quoted BOLD', async () => {
		const { steps, call } = await run(leverUp);

		expect(steps).toEqual(['leverUpTrove']);
		expect(call).toMatchObject({
			address: contractAddress('LeverageWETHZapper', 0),
			chainId: 1,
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
		const { steps, call } = await run({ ...leverDown, branchId: 1 });

		expect(steps).toEqual(['leverDownTrove']);
		expect(call).toMatchObject({
			address: contractAddress('LeverageLSTZapper', 1),
			functionName: 'leverDownTrove'
		});
		expect(call.args).toEqual([{ troveId: 42n, flashLoanAmount: WAD, minBoldAmount: 1900n * WAD }]);
	});

	it('closes from collateral with the flash loan and the collateral floor', async () => {
		const { steps, call } = await run(close);

		expect(steps).toEqual(['closeLeveragedTrove']);
		expect(call).toMatchObject({
			address: contractAddress('LeverageWETHZapper', 0),
			account: ACCOUNT,
			functionName: 'closeTroveFromCollateral'
		});
		expect(call.args).toEqual([42n, 3n * WAD, 7n * WAD]);
	});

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

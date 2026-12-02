import { describe, it, expect, beforeEach, vi } from 'vitest';

const MANAGER = '0xAbCdEf0000000000000000000000000000000001' as const;
const OTHER = '0x2222222222222222222222222222222222222222' as const;
const WAD = 10n ** 18n;

const readContracts = vi.fn();
vi.mock('@wagmi/core', () => ({
	getBlockNumber: async () => 1n,
	getBlock: async () => ({
		number: 1n,
		hash: '0x0000000000000000000000000000000000000000000000000000000000000001'
	}),
	getClient: () => undefined,
	readContracts: (...args: unknown[]) => readContracts(...args)
}));
vi.mock('#lib/internals/web3/index.js', () => ({
	wagmiConfig: {},
	getBranchContract: (branchId: number, name: string) => ({
		abi: [],
		address: `0x${branchId}${name}`
	})
}));
const graphQuery = vi.fn();
vi.mock('#lib/internals/graphql/index.js', () => ({
	graphQuery: (...args: unknown[]) => graphQuery(...args),
	INTEREST_BATCHES: 'INTEREST_BATCHES'
}));

const { readBatchManagers } = await import('#lib/internals/troves/batchManagers.js');

const subgraphRow = (batchManager: string) => ({
	batchManager,
	debt: String(5n * WAD),
	coll: String(2n * WAD),
	annualInterestRate: String(WAD / 20n),
	annualManagementFee: String(WAD / 100n)
});
const bounds = { minInterestRate: 1n, maxInterestRate: 2n, minInterestRateChangePeriod: 3n };
const chainBatch = {
	recordedDebt: 7n * WAD,
	entireCollWithoutRedistribution: 1n * WAD,
	annualInterestRate: WAD / 25n,
	annualManagementFee: WAD / 50n
};

/** The multicalls in the order they are made: the subgraph fallback's batches, then bounds */
function chain(answers: { batches?: unknown[]; bounds: unknown[] }) {
	readContracts.mockImplementation((_config, { contracts }) => {
		const read = contracts[0].functionName;
		return Promise.resolve(read === 'getLatestBatchData' ? answers.batches : answers.bounds);
	});
}

beforeEach(() => {
	graphQuery.mockReset();
	readContracts.mockReset();
});

describe('readBatchManagers', () => {
	it('reads nothing for no addresses', async () => {
		expect(await readBatchManagers(0, [])).toEqual([]);
		expect(graphQuery).not.toHaveBeenCalled();
		expect(readContracts).not.toHaveBeenCalled();
	});

	it('names a manager by branch and lowercased address, with the subgraph’s figures and the chain’s bounds', async () => {
		graphQuery.mockResolvedValue({ interestBatches: [subgraphRow(MANAGER)] });
		chain({ bounds: [{ status: 'success', result: bounds }] });

		const managers = await readBatchManagers(1, [MANAGER]);

		expect(graphQuery).toHaveBeenCalledWith('INTEREST_BATCHES', {
			ids: [`1:${MANAGER.toLowerCase()}`]
		});
		expect(managers).toEqual([
			{
				id: `1:${MANAGER.toLowerCase()}`,
				address: MANAGER.toLowerCase(),
				interestRate: WAD / 20n,
				fee: 0.01,
				boldAmount: 5n * WAD,
				constraints: bounds
			}
		]);
	});

	describe('when the subgraph fails', () => {
		beforeEach(() => {
			graphQuery.mockRejectedValue(new Error('subgraph down'));
		});

		it('reads each manager’s recorded debt and rates from TroveManager', async () => {
			chain({
				batches: [{ status: 'success', result: chainBatch }],
				bounds: [{ status: 'success', result: bounds }]
			});

			expect(await readBatchManagers(0, [MANAGER])).toEqual([
				{
					id: `0:${MANAGER.toLowerCase()}`,
					address: MANAGER.toLowerCase(),
					interestRate: WAD / 25n,
					fee: 0.02,
					boldAmount: 7n * WAD,
					constraints: bounds
				}
			]);
		});

		it('leaves out an address whose batch could not be read', async () => {
			chain({
				batches: [
					{ status: 'failure', error: new Error('revert') },
					{ status: 'success', result: chainBatch }
				],
				bounds: [
					{ status: 'success', result: bounds },
					{ status: 'success', result: bounds }
				]
			});

			const managers = await readBatchManagers(0, [MANAGER, OTHER]);

			expect(managers.map((m) => m.address)).toEqual([OTHER]);
		});
	});

	// An address that isn't a batch manager reads as an empty struct, or fails
	it('leaves out a manager whose bounds could not be read', async () => {
		graphQuery.mockResolvedValue({
			interestBatches: [subgraphRow(MANAGER), subgraphRow(OTHER)]
		});
		chain({
			bounds: [
				{ status: 'failure', error: new Error('revert') },
				{ status: 'success', result: bounds }
			]
		});

		const managers = await readBatchManagers(0, [MANAGER, OTHER]);

		expect(managers.map((m) => m.address)).toEqual([OTHER]);
	});
});

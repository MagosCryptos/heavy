import { describe, it, expect, beforeEach, vi } from 'vitest';

const WAD = 10n ** 18n;
// Capitals that are no checksum, as the list of known delegates may have them
const MANAGER = '0xAbCdEf0000000000000000000000000000000001' as const;
const OTHER = '0x2222222222222222222222222222222222222222' as const;
const NOBODY = '0x3333333333333333333333333333333333333333' as const;

const readContracts = vi.fn();
vi.mock('viem/actions', async (importOriginal) => ({
	...(await importOriginal<typeof import('viem/actions')>()),
	getBlockNumber: async () => 1n,
	getBlock: async () => ({
		number: 1n,
		hash: '0x0000000000000000000000000000000000000000000000000000000000000001'
	}),
	multicall: (...args: unknown[]) => readContracts(...args)
}));
vi.mock('#lib/internals/web3/index.js', () => ({
	wagmiConfig: {},
	getBranchContract: (branchId: number, name: string) => ({
		abi: [],
		address: `${branchId}:${name}`
	})
}));

const { readBatchManagers } = await import('#lib/internals/troves/batchManagers.js');

const bounds = { minInterestRate: 1n, maxInterestRate: 2n, minInterestRateChangePeriod: 3n };
const batch = {
	recordedDebt: 7n * WAD,
	annualInterestRate: WAD / 25n,
	annualManagementFee: WAD / 50n
};

type Call = { address: string; functionName: string; args: [string] };
const ANSWERS: Record<string, object> = {
	'TroveManager.getLatestBatchData': batch,
	'BorrowerOperations.getInterestBatchManager': bounds
};
const zeros = (answer: object) =>
	Object.fromEntries(Object.keys(answer).map((key) => [key, 0n] as const));

// The batch managers of branch 1, by lowercase address. The chain answers any
// other address, on any branch, with zeros: neither call reverts
const registered = [MANAGER.toLowerCase(), OTHER];
/** The function that can't be read, if one can't */
let unread: string | null;

beforeEach(() => {
	unread = null;
	readContracts.mockReset().mockImplementation(async (_config, { contracts }) =>
		(contracts as Call[]).map(({ address, functionName, args: [manager] }) => {
			if (functionName === unread) return { status: 'failure', error: new Error('no answer') };
			const [branch, contract] = address.split(':');
			const answer = ANSWERS[`${contract}.${functionName}`]!;
			const manages = branch === '1' && registered.includes(manager);
			return { status: 'success', result: manages ? answer : zeros(answer) };
		})
	);
});

describe('readBatchManagers', () => {
	it('reads nothing for no addresses', async () => {
		expect(await readBatchManagers(1, [])).toEqual([]);
		expect(readContracts).not.toHaveBeenCalled();
	});

	it('gives a manager its rate, fee, debt and bounds as the chain has them, whatever its checksum', async () => {
		expect(await readBatchManagers(1, [MANAGER])).toEqual([
			{
				address: MANAGER.toLowerCase(),
				interestRate: WAD / 25n,
				fee: 0.02,
				boldAmount: 7n * WAD,
				constraints: bounds
			}
		]);
	});

	// Any address read as a delegate at 0% while the subgraph was down
	it('leaves out an address that manages no batch on the branch', async () => {
		const managers = await readBatchManagers(1, [NOBODY, MANAGER, OTHER]);
		expect(managers.map((manager) => manager.address)).toEqual([MANAGER.toLowerCase(), OTHER]);

		expect(await readBatchManagers(2, [MANAGER])).toEqual([]);
	});

	// It read as "not a delegate"
	it.each(['getLatestBatchData', 'getInterestBatchManager'])(
		'throws when %s could not be read, which says nothing of the address',
		async (functionName) => {
			unread = functionName;
			await expect(readBatchManagers(1, [MANAGER])).rejects.toThrow('no answer');
		}
	);
});

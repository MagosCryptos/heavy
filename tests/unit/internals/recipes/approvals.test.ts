import { describe, it, expect, vi, beforeEach, beforeAll } from 'vitest';
import { tellSending, write } from '../../../mocks/sending.js';
import { contractAddress, encodingWrite, placeholderContracts } from '../../../mocks/realAbis.js';

// Mock wagmi
const mockReadContract = vi.fn();
const mockWriteContract = vi.fn();
const mockWaitForTransactionReceipt = vi.fn();

vi.mock('viem/actions', async (importOriginal) => ({
	...(await importOriginal<typeof import('viem/actions')>()),
	waitForTransactionReceipt: (...args: unknown[]) => mockWaitForTransactionReceipt(...args)
}));
vi.mock('@wagmi/core', () => ({
	readContract: (...args: unknown[]) => mockReadContract(...args),
	writeContract: encodingWrite((...args: unknown[]) => mockWriteContract(...args)),
	// The layer simulates every write first; these pass it through
	simulateContract: vi.fn().mockResolvedValue({ result: undefined, request: {} }),
	getBlockNumber: vi.fn().mockResolvedValue(0n),
	getBlock: vi.fn().mockResolvedValue({
		number: 0n,
		hash: '0x0000000000000000000000000000000000000000000000000000000000000001'
	}),
	getClient: vi.fn()
}));

vi.mock('#lib/internals/web3/index.js', () => ({
	CHAIN_CONFIG: { id: 1, name: 'Ethereum' },
	wagmiConfig: { getClient: () => ({}) },
	...placeholderContracts()
}));

// Import after mocks
import { approvalSteps } from '#lib/internals/recipes/approvals.js';

const ACCOUNT = contractAddress('Account');
// What the calls name, valid addresses since the write is encoded
const TOKEN = contractAddress('Token');
const SPENDER = contractAddress('Spender');

const step = {
	id: 'approve',
	label: 'Approve TOKEN',
	token: TOKEN,
	spender: SPENDER,
	amount: 1000n
};

beforeAll(() => tellSending());

describe('approvalSteps', () => {
	beforeEach(() => {
		vi.clearAllMocks();
	});

	it("reads the account's allowance of the spender", async () => {
		mockReadContract.mockResolvedValue(0n);

		await approvalSteps({ ...step, account: ACCOUNT });

		expect(mockReadContract).toHaveBeenCalledWith(
			expect.anything(),
			expect.objectContaining({
				address: TOKEN,
				functionName: 'allowance',
				args: [ACCOUNT, SPENDER]
			})
		);
	});

	it('is one step, named as asked, when the allowance is short', async () => {
		mockReadContract.mockResolvedValue(999n);

		const steps = await approvalSteps({ ...step, account: ACCOUNT });

		expect(steps.map(({ id, label }) => ({ id, label }))).toEqual([
			{ id: 'approve', label: 'Approve TOKEN' }
		]);
	});

	// An allowance is nothing a value names: the costly reads the flow names
	// are left for the step that spends it
	it('names no kind of data as changed by the approval', async () => {
		mockReadContract.mockResolvedValue(999n);

		const steps = await approvalSteps({ ...step, account: ACCOUNT });

		expect(steps[0]!.invalidates).toEqual([]);
	});

	it('is no step when the allowance covers the amount, exactly or more', async () => {
		mockReadContract.mockResolvedValue(1000n);
		expect(await approvalSteps({ ...step, account: ACCOUNT })).toEqual([]);

		mockReadContract.mockResolvedValue(2000n);
		expect(await approvalSteps({ ...step, account: ACCOUNT })).toEqual([]);
	});

	it('approves exactly the amount, and returns the hash it was given', async () => {
		mockReadContract.mockResolvedValue(0n);
		const mockHash = '0xhash123' as `0x${string}`;
		mockWriteContract.mockResolvedValue(mockHash);
		const [approve] = await approvalSteps({ ...step, account: ACCOUNT });

		const hash = await approve!.send(write);

		expect(mockWriteContract).toHaveBeenCalledWith(
			expect.anything(),
			expect.objectContaining({
				address: TOKEN,
				functionName: 'approve',
				args: [SPENDER, 1000n],
				account: ACCOUNT
			})
		);
		expect(hash).toBe(mockHash);
	});

	// Regression: the approval used to await the receipt on the raw write hash.
	// Under a Safe that value is a safeTxHash, not a mined hash, so the wait
	// hung before the transaction context could resolve it via
	// waitForSafeTransaction — breaking every approval-dependent flow for Safe
	// users. Receipt handling belongs to the context alone; a step only
	// submits and returns.
	it('does not wait for a receipt — the transaction context owns that', async () => {
		mockReadContract.mockResolvedValue(0n);
		mockWriteContract.mockResolvedValue('0xhash123' as `0x${string}`);
		const [approve] = await approvalSteps({ ...step, account: ACCOUNT });

		await approve!.send(write);

		expect(mockWaitForTransactionReceipt).not.toHaveBeenCalled();
	});

	it('reads, and writes nothing, until its step is run', async () => {
		mockReadContract.mockResolvedValue(0n);

		await approvalSteps({ ...step, account: ACCOUNT });

		expect(mockWriteContract).not.toHaveBeenCalled();
	});
});

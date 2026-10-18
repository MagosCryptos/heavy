import { describe, it, expect, vi, beforeEach } from 'vitest';
import { contractAddress, encodingWrite, placeholderContracts } from '../../mocks/realAbis.js';

// Mock wagmi
const mockReadContract = vi.fn();
const mockWriteContract = vi.fn();
const mockWaitForTransactionReceipt = vi.fn();

vi.mock('@wagmi/core', () => ({
	readContract: (...args: unknown[]) => mockReadContract(...args),
	writeContract: encodingWrite((...args: unknown[]) => mockWriteContract(...args)),
	// sendChecked simulates every write first; these pass it through
	simulateContract: vi.fn().mockResolvedValue({ result: undefined, request: {} }),
	getBlockNumber: vi.fn().mockResolvedValue(0n),
	waitForTransactionReceipt: (...args: unknown[]) => mockWaitForTransactionReceipt(...args)
}));

vi.mock('#lib/web3/index.js', () => ({
	CHAIN_CONFIG: { id: 1, name: 'Ethereum' },
	wagmiConfig: {},
	...placeholderContracts()
}));

// Import after mocks
import {
	getAllowance,
	needsApproval,
	approveToken,
	needsCollateralApproval,
	approveCollateralForBorrowing
} from '#lib/transactions/approvals.js';

const ACCOUNT = contractAddress('Account');
// What the calls name, valid addresses since the write is encoded
const TOKEN = contractAddress('Token');
const OWNER = contractAddress('Owner');
const SPENDER = contractAddress('Spender');

describe('Approval Utilities', () => {
	beforeEach(() => {
		vi.clearAllMocks();
	});

	describe('getAllowance', () => {
		it('reads allowance from contract', async () => {
			mockReadContract.mockResolvedValue(1000000000000000000n);

			const allowance = await getAllowance(TOKEN, OWNER, SPENDER);

			expect(mockReadContract).toHaveBeenCalled();
			expect(allowance).toBe(1000000000000000000n);
		});
	});

	describe('needsApproval', () => {
		it('returns true when allowance is less than amount', async () => {
			mockReadContract.mockResolvedValue(500n);

			const needs = await needsApproval(TOKEN, OWNER, SPENDER, 1000n);

			expect(needs).toBe(true);
		});

		it('returns false when allowance is sufficient', async () => {
			mockReadContract.mockResolvedValue(2000n);

			const needs = await needsApproval(TOKEN, OWNER, SPENDER, 1000n);

			expect(needs).toBe(false);
		});

		it('returns false when allowance equals amount', async () => {
			mockReadContract.mockResolvedValue(1000n);

			const needs = await needsApproval(TOKEN, OWNER, SPENDER, 1000n);

			expect(needs).toBe(false);
		});
	});

	describe('approveToken', () => {
		it('submits the approval and returns the hash', async () => {
			const mockHash = '0xhash123' as `0x${string}`;
			mockWriteContract.mockResolvedValue(mockHash);

			const hash = await approveToken(ACCOUNT, TOKEN, SPENDER, 1000n);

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

		// Regression: approveToken used to await the receipt on the raw
		// writeContract hash. Under a Safe that value is a safeTxHash, not a
		// mined hash, so the wait hung before the transaction context could
		// resolve it via waitForSafeTransaction — breaking every
		// approval-dependent flow for Safe users. Receipt handling belongs to
		// the context alone; a step only submits and returns.
		it('does not wait for a receipt — the transaction context owns that', async () => {
			mockWriteContract.mockResolvedValue('0xhash123' as `0x${string}`);

			await approveToken(ACCOUNT, TOKEN, SPENDER, 1000n);

			expect(mockWaitForTransactionReceipt).not.toHaveBeenCalled();
		});
	});

	describe('needsCollateralApproval', () => {
		it('checks collateral token allowance for BorrowerOperations', async () => {
			mockReadContract.mockResolvedValue(0n);

			const needs = await needsCollateralApproval(
				1, // WSTETH branch
				OWNER,
				1000n
			);

			expect(mockReadContract).toHaveBeenCalled();
			expect(needs).toBe(true);
		});

		it('returns false when already approved', async () => {
			mockReadContract.mockResolvedValue(10000n);

			const needs = await needsCollateralApproval(1, OWNER, 1000n);

			expect(needs).toBe(false);
		});
	});

	describe('approveCollateralForBorrowing', () => {
		it('approves collateral token for BorrowerOperations', async () => {
			const mockHash = '0xapprove' as `0x${string}`;
			mockWriteContract.mockResolvedValue(mockHash);

			const hash = await approveCollateralForBorrowing(ACCOUNT, 1, 1000n);

			expect(mockWriteContract).toHaveBeenCalled();
			expect(hash).toBe(mockHash);
		});
	});
});

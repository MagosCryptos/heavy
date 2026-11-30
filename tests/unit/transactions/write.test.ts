import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { BaseError, ContractFunctionRevertedError, decodeErrorResult, type Abi } from 'viem';

const mockSimulateContract = vi.fn();
const mockWriteContract = vi.fn();
const mockGetBlockNumber = vi.fn();
const mockEstimateGas = vi.fn();
const mockIsPlainAccount = vi.fn();

vi.mock('@wagmi/core', () => ({
	simulateContract: (...args: unknown[]) => mockSimulateContract(...args),
	writeContract: (...args: unknown[]) => mockWriteContract(...args),
	getBlockNumber: (...args: unknown[]) => mockGetBlockNumber(...args),
	estimateGas: (...args: unknown[]) => mockEstimateGas(...args)
}));

vi.mock('#lib/internals/web3/index.js', () => ({
	CHAIN_CONFIG: { id: 1 },
	wagmiConfig: { mock: 'config' },
	isPlainAccount: (...args: unknown[]) => mockIsPlainAccount(...args)
}));

// The wallet stack's config, null until it loads
let walletConfig: object | null = null;
vi.mock('#lib/internals/web3/wallet/walletStack.js', () => ({
	loadedWalletConfig: () => walletConfig
}));

// Loaded afresh for each test: the module remembers the block the last step was mined in
type Write = typeof import('#lib/transactions/write.js');
let sendChecked: Write['sendChecked'];
let isSimulationRevert: Write['isSimulationRevert'];
let noteMinedBlock: Write['noteMinedBlock'];
import { LeverageWETHZapper } from '#lib/internals/abi/LeverageWETHZapper.js';
import { BLOCK_TIME_MS } from '#lib/utils/timing.js';

const ACCOUNT = '0x1234567890123456789012345678901234567890' as const;
const ZAPPER = '0xdccbd7a365aee086aa3b4ede8afe895b20770ae3' as const;
const HASH = `0x${'ab'.repeat(32)}` as const;

function params() {
	return {
		address: ZAPPER,
		abi: LeverageWETHZapper,
		chainId: 1,
		account: ACCOUNT,
		functionName: 'closeTroveToRawETH' as const,
		args: [123n] as const
	};
}

describe('sendChecked', () => {
	beforeEach(async () => {
		walletConfig = null;
		vi.resetModules();
		({ sendChecked, isSimulationRevert, noteMinedBlock } =
			await import('#lib/transactions/write.js'));
		mockSimulateContract.mockReset().mockResolvedValue({ result: undefined, request: {} });
		mockWriteContract.mockReset().mockResolvedValue(HASH);
		mockGetBlockNumber.mockReset().mockResolvedValue(0n);
		mockEstimateGas.mockReset().mockResolvedValue(200_000n);
		mockIsPlainAccount.mockReset().mockResolvedValue(true);
	});

	afterEach(() => {
		vi.useRealTimers();
	});

	it('simulates from the sending account, then submits the same parameters', async () => {
		const p = params();

		await expect(sendChecked(p)).resolves.toBe(HASH);

		const [, simulated] = mockSimulateContract.mock.calls[0]!;
		expect(simulated).toMatchObject({
			address: ZAPPER,
			account: ACCOUNT,
			chainId: 1,
			functionName: 'closeTroveToRawETH',
			args: [123n]
		});
		expect(mockWriteContract).toHaveBeenCalledWith({ mock: 'config' }, { ...p, gas: 300_000n });
		expect(mockSimulateContract.mock.invocationCallOrder[0]).toBeLessThan(
			mockWriteContract.mock.invocationCallOrder[0]!
		);
	});

	// viem checks the wallet's chain against `chainId`, and wagmi passes it
	// `chain: null` when there is none: a write that named no chain would go
	// out on whichever the wallet is on. Every caller used to name it.
	it('pins the configured chain on a write that names none', async () => {
		const { chainId: _named, ...unnamed } = params();

		await sendChecked(unnamed);

		expect(mockSimulateContract.mock.calls[0]![1]).toMatchObject({ chainId: 1 });
		expect(mockWriteContract.mock.calls[0]![1]).toMatchObject({ chainId: 1 });
	});

	it('does not let a write name another chain', async () => {
		await sendChecked({ ...params(), chainId: 137 } as unknown as ReturnType<typeof params>);

		expect(mockSimulateContract.mock.calls[0]![1]).toMatchObject({ chainId: 1 });
		expect(mockWriteContract.mock.calls[0]![1]).toMatchObject({ chainId: 1 });
	});

	// The read config has no connector to sign with; the connection lives in
	// the wallet stack's config, which loads on demand
	it('signs through the wallet config and simulates on the read config', async () => {
		walletConfig = { mock: 'wallet' };

		await sendChecked(params());

		expect(mockSimulateContract.mock.calls[0]![0]).toEqual({ mock: 'config' });
		expect(mockWriteContract.mock.calls[0]![0]).toEqual({ mock: 'wallet' });
	});

	it('never prompts the wallet when the simulation reverts', async () => {
		const revert = new Error('execution reverted: TroveExists()');
		mockSimulateContract.mockRejectedValueOnce(revert);

		await expect(sendChecked(params())).rejects.toBe(revert);
		expect(mockWriteContract).not.toHaveBeenCalled();
	});

	it('simulates with the protocol errors added to the ABI', async () => {
		await sendChecked(params());

		const [, simulated] = mockSimulateContract.mock.calls[0]!;
		// The zapper ABI can't name TroveExists; the simulated one can
		const decoded = decodeErrorResult({ abi: simulated.abi as Abi, data: '0xed58d81a' });
		expect(decoded.errorName).toBe('TroveExists');
		// The wallet still gets the caller's own ABI
		expect(mockWriteContract.mock.calls[0]![1].abi).toBe(LeverageWETHZapper);
	});

	// A quote-bound step can't be sent again once its terms revert, but an RPC
	// that is down, or a wallet that declines, says nothing about the terms
	describe('what counts as a simulation revert', () => {
		const revert = () =>
			new BaseError('The contract function reverted', {
				cause: new ContractFunctionRevertedError({
					abi: [],
					functionName: 'closeTroveToRawETH',
					message: 'Too little received'
				})
			});

		it('marks the error of a simulation that reverted', async () => {
			const error = revert();
			mockSimulateContract.mockRejectedValueOnce(error);

			await expect(sendChecked(params())).rejects.toBe(error);
			expect(isSimulationRevert(error)).toBe(true);
		});

		it('does not mark a simulation that failed to run', async () => {
			const down = new BaseError('HTTP request failed');
			mockSimulateContract.mockRejectedValueOnce(down);
			await expect(sendChecked(params())).rejects.toBe(down);
			expect(isSimulationRevert(down)).toBe(false);

			const plain = new Error('fetch failed');
			mockSimulateContract.mockRejectedValueOnce(plain);
			await expect(sendChecked(params())).rejects.toBe(plain);
			expect(isSimulationRevert(plain)).toBe(false);
		});

		it('does not mark a failure of the wallet after a passing simulation', async () => {
			const declined = new Error('User rejected the request');
			mockWriteContract.mockRejectedValueOnce(declined);

			await expect(sendChecked(params())).rejects.toBe(declined);
			expect(isSimulationRevert(declined)).toBe(false);
		});

		it('does not mark what was never thrown by a simulation', () => {
			expect(isSimulationRevert(revert())).toBe(false);
			expect(isSimulationRevert(null)).toBe(false);
			expect(isSimulationRevert('reverted')).toBe(false);
		});
	});

	it('does not poll the block number before any step has been mined', async () => {
		await sendChecked(params());
		expect(mockGetBlockNumber).not.toHaveBeenCalled();
	});

	it('waits until reads have caught up to the last mined step', async () => {
		vi.useFakeTimers();
		noteMinedBlock(100n);
		mockGetBlockNumber
			.mockResolvedValueOnce(98n)
			.mockResolvedValueOnce(99n)
			.mockResolvedValue(100n);

		const sent = sendChecked(params());
		await vi.advanceTimersByTimeAsync(0);
		expect(mockSimulateContract).not.toHaveBeenCalled();

		await vi.advanceTimersByTimeAsync(2_000);
		await sent;

		expect(mockGetBlockNumber).toHaveBeenCalledTimes(3);
		expect(mockSimulateContract).toHaveBeenCalledTimes(1);
	});

	// A read RPC a block behind gets a block's time to catch up. Simulated
	// there, the step would revert for want of what the last step did, and a
	// quote-bound one would say its quote went stale
	it('fails, without simulating, when reads are still behind after a block', async () => {
		vi.useFakeTimers();
		noteMinedBlock(100n);
		mockGetBlockNumber.mockResolvedValue(99n);

		const failure = sendChecked(params()).catch((e: unknown) => e);
		await vi.advanceTimersByTimeAsync(BLOCK_TIME_MS - 1_000);
		expect(mockSimulateContract).not.toHaveBeenCalled();
		await vi.advanceTimersByTimeAsync(1_000);
		const error = await failure;

		expect(error).toBeInstanceOf(Error);
		expect((error as Error).message).toMatch(/hasn't caught up .* Retry in a moment/);
		// Not a revert of the step: the modal offers Retry, not Start again
		expect(isSimulationRevert(error)).toBe(false);
		expect(mockSimulateContract).not.toHaveBeenCalled();
		expect(mockWriteContract).not.toHaveBeenCalled();
	});

	// A write's gas can grow between the wallet's estimate and its block (a
	// sorted-list insert walks further once its hints went stale), and wallets
	// add little or nothing over the estimate themselves
	describe('gas', () => {
		it('sends the estimate and 100k more, from the sending account', async () => {
			await sendChecked(params());

			expect(mockEstimateGas.mock.calls[0]![1]).toMatchObject({
				account: ACCOUNT,
				to: ZAPPER,
				chainId: 1
			});
			expect(mockWriteContract.mock.calls[0]![1].gas).toBe(300_000n);
		});

		it('sends a quarter more when that is more than 100k', async () => {
			mockEstimateGas.mockResolvedValue(1_000_000n);

			await sendChecked(params());

			expect(mockWriteContract.mock.calls[0]![1].gas).toBe(1_250_000n);
		});

		it('sends the caller’s larger minimum over the estimate', async () => {
			await sendChecked(params(), { minGasHeadroom: 500_000n });

			expect(mockWriteContract.mock.calls[0]![1].gas).toBe(700_000n);
		});

		it('keeps gas the caller set', async () => {
			await sendChecked({ ...params(), gas: 42_000n });

			expect(mockEstimateGas).not.toHaveBeenCalled();
			expect(mockWriteContract.mock.calls[0]![1].gas).toBe(42_000n);
		});

		// A Safe or another contract account has its gas worked out by its own service
		it('leaves it to the wallet for an account with code', async () => {
			mockIsPlainAccount.mockResolvedValue(false);

			await sendChecked(params());

			expect(mockEstimateGas).not.toHaveBeenCalled();
			expect(mockWriteContract.mock.calls[0]![1]).not.toHaveProperty('gas');
		});

		// The simulation passed: the write is sent, and the wallet estimates
		it('leaves it to the wallet when the estimate fails', async () => {
			mockEstimateGas.mockRejectedValue(new Error('RPC down'));

			await expect(sendChecked(params())).resolves.toBe(HASH);

			expect(mockWriteContract.mock.calls[0]![1]).not.toHaveProperty('gas');
		});
	});
});

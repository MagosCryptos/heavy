import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { ConnectorNotConnectedError, type Config } from '@wagmi/core';
import {
	BaseError,
	ContractFunctionRevertedError,
	decodeErrorResult,
	encodeErrorResult,
	parseAbi,
	type Abi
} from 'viem';
import { configure } from '#lib/web3state/index.js';
import { config as settings } from '#lib/web3state/config.js';
import { isSimulationRevert, writeContractOn, type WriteContract } from '#lib/web3state/write.js';
import { nodeFailure } from '../../mocks/rpcFailures.js';
import { tellSending } from '../../mocks/sending.js';
import { getTestClient, testClientOf } from '../../mocks/testClient.js';

const HEAD = vi.hoisted(() => `0x${'0'.repeat(63)}1` as const);

const mockSimulateContract = vi.fn();
const mockWriteContract = vi.fn();
const mockEstimateGas = vi.fn();
const mockGetCode = vi.fn();

vi.mock('@wagmi/core', async (importOriginal) => ({
	// wagmi's own error classes: the layer refuses with one
	...(await import('../../mocks/wagmiAnswers.js')).walletErrorsOf(await importOriginal()),
	writeContract: (...args: unknown[]) => mockWriteContract(...args)
}));
vi.mock('viem/actions', async (importOriginal) => ({
	...(await importOriginal<typeof import('viem/actions')>()),
	simulateContract: (...args: unknown[]) => mockSimulateContract(...args),
	estimateGas: (...args: unknown[]) => mockEstimateGas(...args),
	getCode: (...args: unknown[]) => mockGetCode(...args),
	// The sender's code is read at the block the reads are made at: block 1
	getBlock: async () => ({ number: 1n, hash: HEAD })
}));

// The write of a transaction on chain 1, as it hands one to its `send`
const writeContract: WriteContract = (call, options) => writeContractOn(1)(call, options);

// The config the layer reads through: its client of a chain is what the
// simulation, the sender's code and the gas estimate go out through
const READS = { mock: 'config', chains: [], getClient: getTestClient } as unknown as Config;
// The config that holds the wallet's connection, null until it loads
let walletConfig: Config | null = null;

// The contract called declares one error of its own, and a revert bubbles up
// through it from another, whose errors the layer is told
const VAULT = parseAbi(['function close(uint256 id)', 'error NotOwner()']);
const ERRORS = parseAbi(['error NotOwner()', 'error Exists()', 'error Exists()']);

const ACCOUNT = '0x1234567890123456789012345678901234567890' as const;
const VAULT_ADDRESS = '0xdccbd7a365aee086aa3b4ede8afe895b20770ae3' as const;
const HASH = `0x${'ab'.repeat(32)}` as const;

function params() {
	return {
		address: VAULT_ADDRESS,
		abi: VAULT,
		chainId: 1,
		account: ACCOUNT,
		functionName: 'close' as const,
		args: [123n] as const
	};
}

describe('writeContract', () => {
	beforeEach(async () => {
		walletConfig = null;
		await tellSending(
			{
				signer: {
					wagmi: () => walletConfig,
					account: () => ACCOUNT,
					chainId: () => 1,
					onChange: () => () => {}
				},
				errors: ERRORS
			},
			READS
		);
		mockSimulateContract.mockReset().mockResolvedValue({ result: undefined, request: {} });
		mockWriteContract.mockReset().mockResolvedValue(HASH);
		mockEstimateGas.mockReset().mockResolvedValue(200_000n);
		// No code: an account that signs with its own key
		mockGetCode.mockReset().mockResolvedValue(undefined);
	});

	it('simulates from the sending account, then submits the same parameters', async () => {
		const p = params();

		await expect(writeContract(p)).resolves.toBe(HASH);

		const [through, simulated] = mockSimulateContract.mock.calls[0]!;
		expect(through).toBe(testClientOf(1));
		expect(simulated).toMatchObject({
			address: VAULT_ADDRESS,
			account: ACCOUNT,
			functionName: 'close',
			args: [123n]
		});
		expect(mockWriteContract).toHaveBeenCalledWith(READS, { ...p, gas: 300_000n });
		expect(mockSimulateContract.mock.invocationCallOrder[0]).toBeLessThan(
			mockWriteContract.mock.invocationCallOrder[0]!
		);
	});

	// The layer was told who signs. wagmi's simulation asks the config it is
	// handed for the connected account, and the reads' config holds no
	// connection where the wallet's is another: such a call failed as not
	// connected, with a wallet connected (until 2026-12-25)
	describe('a call that names no account', () => {
		const unnamed = () => {
			const { account: _account, ...call } = params();
			return call;
		};

		it('is made as the account that signs: simulated from it, and sent from it with gas over its estimate', async () => {
			await expect(writeContract(unnamed())).resolves.toBe(HASH);

			expect(mockSimulateContract.mock.calls[0]![1]).toMatchObject({ account: ACCOUNT });
			expect(mockWriteContract.mock.calls[0]![1]).toMatchObject({
				account: ACCOUNT,
				gas: 300_000n
			});
		});

		// The wallet says whether it holds the account named: wagmi's write
		// refuses one it does not
		it('leaves a call that names an account to that account, whoever signs', async () => {
			const OTHER = '0x00000000000000000000000000000000000000Aa';

			await writeContract({ ...params(), account: OTHER });

			expect(mockSimulateContract.mock.calls[0]![1]).toMatchObject({ account: OTHER });
			expect(mockWriteContract.mock.calls[0]![1]).toMatchObject({ account: OTHER });
		});

		it('is refused with no account connected, as wagmi’s write refuses it, before anything is simulated', async () => {
			await tellSending(
				{ signer: { account: () => null, chainId: () => 1, onChange: () => () => {} } },
				READS
			);

			await expect(writeContract(unnamed())).rejects.toBeInstanceOf(ConnectorNotConnectedError);
			expect(mockSimulateContract).not.toHaveBeenCalled();
		});
	});

	// viem checks the wallet's chain against `chainId`, and wagmi has it check
	// only a write that names one: one that named none would go out on
	// whichever chain the wallet is on. Every caller used to name it.
	it('pins its chain on a write that names none', async () => {
		const { chainId: _named, ...unnamed } = params();

		await writeContract(unnamed);

		expect(mockSimulateContract.mock.calls[0]![0]).toBe(testClientOf(1));
		expect(mockWriteContract.mock.calls[0]![1]).toMatchObject({ chainId: 1 });
	});

	// A write is its transaction's, on the chain that one is of: the chain the
	// app reads is nothing it asks. Until 2026-12-24 a write went by the chain
	// the app read as it was called, and estimated its gas on the one read
	// after the simulation
	it('pins a write, its simulation, who signs and its gas estimate to the chain it is of, whatever the app reads', async () => {
		let reads = 1;
		configure({ chain: { id: () => reads } });
		mockSimulateContract.mockImplementation(async () => {
			reads = 5;
			return { result: undefined, request: {} };
		});
		try {
			await writeContractOn(10)(params());

			// What is asked of the chain goes out through that chain's client,
			// and the wallet is asked to write on it
			expect(
				[mockSimulateContract, mockGetCode, mockEstimateGas].map(
					(asked) => asked.mock.calls[0]![0].chain.id
				)
			).toEqual([10, 10, 10]);
			expect(mockWriteContract.mock.calls[0]![1].chainId).toBe(10);
		} finally {
			configure({ chain: { id: () => 1 } });
		}
	});

	it('does not let a write name another chain', async () => {
		await writeContract({ ...params(), chainId: 137 } as unknown as ReturnType<typeof params>);

		expect(mockSimulateContract.mock.calls[0]![0]).toBe(testClientOf(1));
		expect(mockSimulateContract.mock.calls[0]![1]).not.toHaveProperty('chainId');
		expect(mockWriteContract.mock.calls[0]![1]).toMatchObject({ chainId: 1 });
	});

	// The read config may have no connector to sign with, the connection being
	// in another, which can load late
	it('signs through the wallet config and simulates on the read config', async () => {
		walletConfig = { mock: 'wallet' } as unknown as Config;

		await writeContract(params());

		expect(mockSimulateContract.mock.calls[0]![0]).toBe(testClientOf(1));
		expect(mockWriteContract.mock.calls[0]![0]).toEqual({ mock: 'wallet' });
	});

	it('never prompts the wallet when the simulation reverts', async () => {
		const revert = new Error('execution reverted: Exists()');
		mockSimulateContract.mockRejectedValueOnce(revert);

		await expect(writeContract(params())).rejects.toBe(revert);
		expect(mockWriteContract).not.toHaveBeenCalled();
	});

	it('simulates with the errors the layer was told added to the ABI, each once', async () => {
		await writeContract(params());

		const [, simulated] = mockSimulateContract.mock.calls[0]!;
		const exists = encodeErrorResult({ abi: ERRORS, errorName: 'Exists' });
		// The call's own ABI can't name it; the simulated one can
		expect(() => decodeErrorResult({ abi: VAULT as Abi, data: exists })).toThrow();
		expect(decodeErrorResult({ abi: simulated.abi as Abi, data: exists }).errorName).toBe('Exists');
		const names = (simulated.abi as Abi).flatMap((item) =>
			item.type === 'error' ? item.name : []
		);
		expect(names).toEqual(['NotOwner', 'Exists']);
		// The wallet still gets the caller's own ABI
		expect(mockWriteContract.mock.calls[0]![1].abi).toBe(VAULT);
	});

	it('simulates with the call’s own ABI when the layer was told no errors', async () => {
		await tellSending({}, READS);

		await writeContract(params());

		expect(mockSimulateContract.mock.calls[0]![1].abi).toEqual(VAULT);
	});

	it('refuses to send before the layer is told how it reaches the chain', async () => {
		configure({ wagmi: null });

		await expect(writeContract(params())).rejects.toThrow('configure({ wagmi })');
		expect(mockSimulateContract).not.toHaveBeenCalled();
		expect(mockWriteContract).not.toHaveBeenCalled();
	});

	it('refuses to send before the layer is told who signs', async () => {
		configure({ signer: null });

		await expect(writeContract(params())).rejects.toThrow('configure({ signer })');
		expect(mockWriteContract).not.toHaveBeenCalled();
	});

	// A write is no flow: who signs is told beside the config. Until
	// 2026-12-24 the signer was one of the flow settings, so an app that only
	// sent had to say how a flow's failure is worded
	it('sends with nothing told of flows', async () => {
		configure({ flows: null });

		await expect(writeContract(params())).resolves.toBe(HASH);
	});

	// A quote-bound step can't be sent again once its terms revert, but an RPC
	// that is down, or a wallet that declines, says nothing about the terms
	describe('what counts as a simulation revert', () => {
		const revert = () =>
			new BaseError('The contract function reverted', {
				cause: new ContractFunctionRevertedError({
					abi: [],
					functionName: 'close',
					message: 'Too little received'
				})
			});

		it('marks the error of a simulation that reverted', async () => {
			const error = revert();
			mockSimulateContract.mockRejectedValueOnce(error);

			await expect(writeContract(params())).rejects.toBe(error);
			expect(isSimulationRevert(error)).toBe(true);
		});

		it('does not mark a simulation that failed to run', async () => {
			const down = new BaseError('HTTP request failed');
			mockSimulateContract.mockRejectedValueOnce(down);
			await expect(writeContract(params())).rejects.toBe(down);
			expect(isSimulationRevert(down)).toBe(false);

			const plain = new Error('fetch failed');
			mockSimulateContract.mockRejectedValueOnce(plain);
			await expect(writeContract(params())).rejects.toBe(plain);
			expect(isSimulationRevert(plain)).toBe(false);

			// viem words this one as a revert
			const internal = await nodeFailure({ code: -32603, message: 'Internal error' });
			mockSimulateContract.mockRejectedValueOnce(internal);
			await expect(writeContract(params())).rejects.toBe(internal);
			expect(isSimulationRevert(internal)).toBe(false);
		});

		it('does not mark a failure of the wallet after a passing simulation', async () => {
			const declined = new Error('User rejected the request');
			mockWriteContract.mockRejectedValueOnce(declined);

			await expect(writeContract(params())).rejects.toBe(declined);
			expect(isSimulationRevert(declined)).toBe(false);
		});

		it('does not mark what was never thrown by a simulation', () => {
			expect(isSimulationRevert(revert())).toBe(false);
			expect(isSimulationRevert(null)).toBe(false);
			expect(isSimulationRevert('reverted')).toBe(false);
		});
	});

	// A write's gas can grow between the wallet's estimate and its block (a
	// sorted-list insert walks further once its hints went stale), and wallets
	// add little or nothing over the estimate themselves
	describe('gas', () => {
		it('sends the estimate and 100k more, from the sending account', async () => {
			await writeContract(params());

			expect(mockEstimateGas.mock.calls[0]![0]).toBe(testClientOf(1));
			expect(mockEstimateGas.mock.calls[0]![1]).toMatchObject({
				account: ACCOUNT,
				to: VAULT_ADDRESS
			});
			expect(mockWriteContract.mock.calls[0]![1].gas).toBe(300_000n);
		});

		// A payable call estimated without its value reverts, and the wallet would
		// then be left to work out the gas; on another chain it is another call
		it('estimates the very call that is sent, on the chain the layer was told', async () => {
			await writeContract({ ...params(), chainId: 5, value: 7n } as never);

			expect(mockEstimateGas).toHaveBeenCalledWith(
				testClientOf(1),
				expect.objectContaining({ to: VAULT_ADDRESS, account: ACCOUNT, value: 7n })
			);
			expect(mockGetCode).toHaveBeenCalledWith(testClientOf(1), {
				address: ACCOUNT,
				blockHash: HEAD,
				requireCanonical: true
			});
		});

		it('sends a quarter more when that is more than 100k', async () => {
			mockEstimateGas.mockResolvedValue(1_000_000n);

			await writeContract(params());

			expect(mockWriteContract.mock.calls[0]![1].gas).toBe(1_250_000n);
		});

		it('sends the caller’s larger minimum over the estimate', async () => {
			await writeContract(params(), { minGasHeadroom: 500_000n });

			expect(mockWriteContract.mock.calls[0]![1].gas).toBe(700_000n);
		});

		// What every write gets over its estimate is the app's to say: a
		// quarter or 100k is what the layer goes by until it does
		describe('where the app says what a write gets over its estimate', () => {
			const usual = vi.fn((estimate: bigint) => estimate / 10n);
			const { gasHeadroom } = settings;
			beforeEach(() => configure({ gasHeadroom: usual }));
			afterEach(() => configure({ gasHeadroom }));

			it('sends the estimate and what the app said of it', async () => {
				await writeContract(params());

				expect(usual).toHaveBeenLastCalledWith(200_000n);
				expect(mockWriteContract.mock.calls[0]![1].gas).toBe(220_000n);
			});

			it.each([
				[50_000n, 250_000n],
				[5_000n, 220_000n]
			])(
				'sends the larger of that and what the call asked for at least (%s)',
				async (minGasHeadroom, gas) => {
					await writeContract(params(), { minGasHeadroom });

					expect(mockWriteContract.mock.calls[0]![1].gas).toBe(gas);
				}
			);
		});

		it('keeps gas the caller set', async () => {
			await writeContract({ ...params(), gas: 42_000n });

			expect(mockEstimateGas).not.toHaveBeenCalled();
			expect(mockWriteContract.mock.calls[0]![1].gas).toBe(42_000n);
		});

		// A multisig or another contract account has its gas worked out by its own service
		it('leaves it to the wallet for an account with code', async () => {
			mockGetCode.mockResolvedValue('0x60806040');

			await writeContract(params());

			expect(mockEstimateGas).not.toHaveBeenCalled();
			expect(mockWriteContract.mock.calls[0]![1]).not.toHaveProperty('gas');
		});

		// The simulation passed: the write is sent, and the wallet estimates
		it('leaves it to the wallet when the estimate fails', async () => {
			mockEstimateGas.mockRejectedValue(new Error('RPC down'));

			await expect(writeContract(params())).resolves.toBe(HASH);

			expect(mockWriteContract.mock.calls[0]![1]).not.toHaveProperty('gas');
		});
	});
});

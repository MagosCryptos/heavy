import { describe, it, expect, vi, beforeEach } from 'vitest';
import {
	ContractFunctionRevertedError,
	decodeErrorResult,
	encodeErrorResult,
	parseAbi,
	type Abi
} from 'viem';
import { LeverageWETHZapper } from '#lib/internals/abi/LeverageWETHZapper.js';
import { CHAIN_CONFIG } from '#lib/internals/web3/env.js';
import { wagmiConfig } from '#lib/internals/web3/index.js';
import { Web3Transaction } from '#lib/web3state/index.js';
import { tellLayerSettings } from '../../../mocks/flowContext.js';

// What the app tells the web3state layer, seen in what the layer then sends

const wagmi = vi.hoisted(() => ({ simulateContract: vi.fn(), writeContract: vi.fn() }));
const stack = vi.hoisted(() => ({ config: null as object | null }));

// The wallet is asked through wagmi, on the config that holds its connection
vi.mock('@wagmi/core', async (importOriginal) => ({
	...(await importOriginal<typeof import('@wagmi/core')>()),
	writeContract: wagmi.writeContract
}));
// What is asked of the chain goes out through viem's actions, on the client
// the read config holds for the chain
vi.mock('viem/actions', async (importOriginal) => ({
	...(await importOriginal<typeof import('viem/actions')>()),
	simulateContract: wagmi.simulateContract,
	getCode: async () => undefined,
	estimateGas: async () => 200_000n,
	// The sender's code is read at the block the reads are made at, which the
	// layer asks for
	getBlock: async () => ({ number: 1n, hash: `0x${'0'.repeat(63)}1` })
}));
vi.mock('#lib/internals/web3/wallet/walletStack.js', async (importOriginal) => ({
	...(await importOriginal<typeof import('#lib/internals/web3/wallet/walletStack.js')>()),
	loadedWalletConfig: () => stack.config
}));

await tellLayerSettings();
const { FLOW_SETTINGS } = await import('#lib/state/transactions/flowSettings.js');

// A transaction of the layer's sends this call, as a step's does, as far as
// asking the wallet: what becomes of it afterwards is no part of these tests
async function send() {
	const transaction = new Web3Transaction({
		invalidates: [],
		send: (writeContract) =>
			writeContract({
				address: '0xdccbd7a365aee086aa3b4ede8afe895b20770ae3',
				abi: LeverageWETHZapper,
				account: '0x1234567890123456789012345678901234567890',
				functionName: 'closeTroveToRawETH',
				args: [123n]
			})
	});
	// The wallet is asked and does not answer: no wait for a receipt begins
	wagmi.writeContract.mockReturnValue(new Promise(() => {}));
	void transaction.run();
	await vi.waitFor(() => expect(wagmi.writeContract).toHaveBeenCalled());
	transaction.stop();
}

describe('FLOW_SETTINGS', () => {
	beforeEach(() => {
		stack.config = null;
		wagmi.simulateContract.mockReset().mockResolvedValue({});
		wagmi.writeContract.mockReset().mockResolvedValue(`0x${'ab'.repeat(32)}`);
	});

	// The read config has no connector to sign with: the connection lives in
	// the wallet stack's, which loads on demand
	it('has a call simulated on the read config and signed through the wallet stack’s', async () => {
		stack.config = { mock: 'wallet' };

		await send();

		expect(wagmi.simulateContract.mock.calls[0]![0]).toBe(
			wagmiConfig.getClient({ chainId: CHAIN_CONFIG.id })
		);
		expect(wagmi.writeContract.mock.calls[0]![0]).toBe(stack.config);
		expect(wagmi.writeContract.mock.calls[0]![1]).toMatchObject({ chainId: CHAIN_CONFIG.id });
	});

	it('has a revert decoded with the protocol’s errors, which the zapper’s ABI lacks', async () => {
		await send();

		const { abi } = wagmi.simulateContract.mock.calls[0]![1] as { abi: Abi };
		// TroveExists(), from BorrowerOperations
		expect(decodeErrorResult({ abi, data: '0xed58d81a' }).errorName).toBe('TroveExists');
	});

	// A step built from a quote ends its flow once it would revert, and the flow
	// says what to do then. Several of the failures said it as well, and one
	// they had no words for ran into the sentence after it
	it.each([
		'Too little received',
		'WZ: Not enough collateral received',
		'GCZ: Not enough collateral received',
		'BAL#528',
		'CR: Fee exceeded provided maximum',
		'Insufficient collateral redeemed',
		'some other refusal'
	])('says once to start again after "%s"', (message) => {
		const reason = parseAbi(['error Error(string)']);
		const failure = new ContractFunctionRevertedError({
			abi: LeverageWETHZapper,
			data: encodeErrorResult({ abi: reason, args: [message] }),
			functionName: 'closeTroveFromCollateral'
		});
		const { describe: say, messages } = FLOW_SETTINGS;

		expect(
			messages
				.termsMoved(say(failure))
				.split(/(?<=[.]) /)
				.slice(-2)
		).toEqual([
			'This step was built from figures read when you started.',
			'Start again for fresh ones.'
		]);
		expect(messages.termsMoved(say(failure)).match(/again/gi)).toHaveLength(1);
	});
});

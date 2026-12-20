import { describe, it, expect, vi, beforeEach } from 'vitest';
import { decodeErrorResult, type Abi } from 'viem';
import { LeverageWETHZapper } from '#lib/internals/abi/LeverageWETHZapper.js';
import { CHAIN_CONFIG } from '#lib/internals/web3/env.js';
import { wagmiConfig } from '#lib/internals/web3/index.js';
import { writeContract } from '#lib/web3state/index.js';
import { tellFlowSettings } from '../../../mocks/flowContext.js';

// What the app tells the web3state layer, seen in what the layer then sends

const wagmi = vi.hoisted(() => ({ simulateContract: vi.fn(), writeContract: vi.fn() }));
const stack = vi.hoisted(() => ({ config: null as object | null }));

vi.mock('@wagmi/core', async (importOriginal) => ({
	...(await importOriginal<typeof import('@wagmi/core')>()),
	...wagmi,
	getBytecode: async () => undefined,
	estimateGas: async () => 200_000n
}));
vi.mock('#lib/internals/web3/wallet/walletStack.js', async (importOriginal) => ({
	...(await importOriginal<typeof import('#lib/internals/web3/wallet/walletStack.js')>()),
	loadedWalletConfig: () => stack.config
}));

await tellFlowSettings();

const send = () =>
	writeContract({
		address: '0xdccbd7a365aee086aa3b4ede8afe895b20770ae3',
		abi: LeverageWETHZapper,
		account: '0x1234567890123456789012345678901234567890',
		functionName: 'closeTroveToRawETH',
		args: [123n]
	});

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

		expect(wagmi.simulateContract.mock.calls[0]![0]).toBe(wagmiConfig);
		expect(wagmi.writeContract.mock.calls[0]![0]).toBe(stack.config);
		expect(wagmi.writeContract.mock.calls[0]![1]).toMatchObject({ chainId: CHAIN_CONFIG.id });
	});

	it('has a revert decoded with the protocol’s errors, which the zapper’s ABI lacks', async () => {
		await send();

		const { abi } = wagmi.simulateContract.mock.calls[0]![1] as { abi: Abi };
		// TroveExists(), from BorrowerOperations
		expect(decodeErrorResult({ abi, data: '0xed58d81a' }).errorName).toBe('TroveExists');
	});
});

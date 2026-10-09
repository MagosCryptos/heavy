import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import type { StakeLqtyRequest } from '#lib/transactions/types.js';
import type { Address } from '#lib/types/index.js';

const MOCK_ACCOUNT = '0x1234567890123456789012345678901234567890' as Address;
const PROXY = '0x15b259757534ae0335afb93d95ac20bce74a1adf' as Address;
const MOCK_TX_HASH =
	'0xabcdef1234567890abcdef1234567890abcdef1234567890abcdef1234567890' as `0x${string}`;

// Runtime bytecode of a deployed minimal-proxy clone. The real UserProxy is a
// clone of exactly this shape: it forwards everything and exposes no getters.
const CLONE_BYTECODE =
	'0x363d3d373d3d3d363d73bebebebebebebebebebebebebebebebebebebebe5af43d82803e903d91602b57fd5bf3';

let mockReadContract: ReturnType<typeof vi.fn>;
let mockWriteContract: ReturnType<typeof vi.fn>;
let mockGetBytecode: ReturnType<typeof vi.fn>;

async function buildSteps(amount = 100n * 10n ** 18n) {
	const { getStakeLqtySteps } = await import('#lib/transactions/flows/stake.js');
	const request: StakeLqtyRequest = {
		flowId: 'stakeLqty',
		account: MOCK_ACCOUNT,
		amount
	};
	return getStakeLqtySteps(request);
}

describe('Stake LQTY flow — staking proxy detection', () => {
	beforeEach(() => {
		vi.clearAllMocks();
		vi.resetModules();

		// wagmi actions take (config, params)
		mockReadContract = vi
			.fn()
			.mockImplementation(async (_config: unknown, params: { functionName: string }) => {
				if (params.functionName === 'deriveUserProxyAddress') return PROXY;
				// allowance: already approved, so approval steps stay out of the way
				if (params.functionName === 'allowance') return 2n ** 255n;
				throw new Error(`unexpected read: ${params.functionName}`);
			});
		mockWriteContract = vi.fn().mockResolvedValue(MOCK_TX_HASH);
		mockGetBytecode = vi.fn();

		vi.doMock('@wagmi/core', () => ({
			readContract: mockReadContract,
			readContracts: vi.fn(),
			writeContract: mockWriteContract,
			getBytecode: mockGetBytecode,
			waitForTransactionReceipt: vi.fn().mockResolvedValue({ status: 'success' })
		}));

		vi.doMock('#lib/web3/index.js', () => ({
			CHAIN_CONFIG: { id: 1, name: 'Ethereum' },
			wagmiConfig: {},
			getBranchContract: vi.fn(() => ({ address: '0xbranch' as Address, abi: [] })),
			getProtocolContract: vi.fn((name: string) => ({
				address: `0x${name}` as Address,
				abi: []
			}))
		}));

		vi.doMock('#lib/web3/env', () => ({ LIQUITY_GOVERNANCE_URL: '' }));
		vi.doMock('#lib/graphql/client.js', () => ({ graphQuery: vi.fn() }));
	});

	afterEach(() => {
		vi.resetModules();
	});

	it('does not re-deploy a proxy that already has code', async () => {
		// A returning staker. The real proxy is a clone with no `owner()`, so any
		// probe that calls a method on it reverts and reads as "not deployed" —
		// the deploy step it then adds reverts with UserProxyAlreadyDeployed and
		// blocks every subsequent step, including the stake itself.
		mockGetBytecode.mockResolvedValue(CLONE_BYTECODE);

		const steps = await buildSteps();

		expect(steps.map((s) => s.id)).toEqual(['stake']);
	});

	it('deploys a proxy for an account that has never staked', async () => {
		// wagmi returns undefined (not '0x') for an address with no code
		mockGetBytecode.mockResolvedValue(undefined);

		const steps = await buildSteps();

		expect(steps.map((s) => s.id)).toEqual(['deployProxy', 'stake']);
	});

	it('treats empty bytecode as an undeployed proxy', async () => {
		mockGetBytecode.mockResolvedValue('0x');

		const steps = await buildSteps();

		expect(steps.map((s) => s.id)).toEqual(['deployProxy', 'stake']);
	});

	it('checks bytecode rather than calling a method on the proxy', async () => {
		mockGetBytecode.mockResolvedValue(CLONE_BYTECODE);

		await buildSteps();

		expect(mockGetBytecode).toHaveBeenCalledWith(
			expect.anything(),
			expect.objectContaining({ address: PROXY, chainId: 1 })
		);
		// Nothing may be called *on* the proxy: a clone answers none of it
		for (const call of mockReadContract.mock.calls) {
			expect(call[1]?.address).not.toBe(PROXY);
		}
	});

	it('refuses to build the flow when the bytecode read fails', async () => {
		// Guessing either way costs the user a reverting transaction, so the
		// failure must surface instead of picking a branch.
		mockGetBytecode.mockRejectedValue(new Error('RPC unavailable'));

		await expect(buildSteps()).rejects.toThrow('RPC unavailable');
		expect(mockWriteContract).not.toHaveBeenCalled();
	});
});

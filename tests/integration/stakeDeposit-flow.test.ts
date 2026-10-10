import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import type { StakeLqtyRequest } from '#lib/transactions/types.js';
import type { Address } from '#lib/types/index.js';
import {
	computeUserProxyAddress,
	USER_PROXY_IMPLEMENTATIONS,
	USER_PROXY_MISMATCH_MESSAGE
} from '#lib/governance/userProxy.js';

const MOCK_ACCOUNT = '0x1234567890123456789012345678901234567890' as Address;
const GOVERNANCE = '0x807def5e7d057df05c796f4bc75c3fe82bd6eee1' as Address;
// The account's real CREATE2 proxy, which the flow computes and the RPC confirms
const PROXY = computeUserProxyAddress(GOVERNANCE, USER_PROXY_IMPLEMENTATIONS[1]!, MOCK_ACCOUNT);
const ROGUE = '0x9999999999999999999999999999999999999999' as Address;
const MOCK_TX_HASH =
	'0xabcdef1234567890abcdef1234567890abcdef1234567890abcdef1234567890' as `0x${string}`;

// Runtime bytecode of a deployed minimal-proxy clone. The real UserProxy is a
// clone of exactly this shape: it forwards everything and exposes no getters.
const CLONE_BYTECODE =
	'0x363d3d373d3d3d363d73bebebebebebebebebebebebebebebebebebebebe5af43d82803e903d91602b57fd5bf3';

let reportedProxy: Address;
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
		reportedProxy = PROXY;

		// wagmi actions take (config, params)
		mockReadContract = vi
			.fn()
			.mockImplementation(async (_config: unknown, params: { functionName: string }) => {
				if (params.functionName === 'deriveUserProxyAddress') return reportedProxy;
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
				address: name === 'Governance' ? GOVERNANCE : (`0x${name}` as Address),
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

	it('refuses a proxy address the RPC made up, before any approval', async () => {
		// The LQTY approval goes to the proxy, so an RPC that names its own
		// address would collect the approval. The flow computes the address and
		// won't build on a different one.
		reportedProxy = ROGUE;
		mockGetBytecode.mockResolvedValue(CLONE_BYTECODE);

		await expect(buildSteps()).rejects.toThrow(USER_PROXY_MISMATCH_MESSAGE);
		expect(mockReadContract.mock.calls.map((c) => c[1].functionName)).not.toContain('allowance');
		expect(mockWriteContract).not.toHaveBeenCalled();

		const { describeFlowStartError } = await import('#lib/transactions/startError.js');
		expect(describeFlowStartError(new Error(USER_PROXY_MISMATCH_MESSAGE))).toMatch(
			/^Staking is blocked: your RPC reported a different governance proxy address/
		);
	});

	it('approves LQTY to the computed proxy', async () => {
		mockGetBytecode.mockResolvedValue(CLONE_BYTECODE);
		mockReadContract.mockImplementation(
			async (_config: unknown, params: { functionName: string }) => {
				if (params.functionName === 'deriveUserProxyAddress') return reportedProxy;
				if (params.functionName === 'allowance') return 0n;
				throw new Error(`unexpected read: ${params.functionName}`);
			}
		);

		const steps = await buildSteps();

		expect(steps.map((s) => s.id)).toEqual(['approve', 'stake']);
		const allowanceRead = mockReadContract.mock.calls.find(
			(c) => c[1].functionName === 'allowance'
		);
		expect(allowanceRead?.[1].args).toEqual([MOCK_ACCOUNT, PROXY]);
	});
});

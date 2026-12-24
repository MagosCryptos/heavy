import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { tellSending } from '../mocks/sending.js';
import type { Write } from '#lib/web3state/index.js';
import type { StakeLqtyRequest } from '#lib/internals/recipes/types.js';
import type { Address } from '#lib/types/index.js';
import {
	computeUserProxyAddress,
	USER_PROXY_IMPLEMENTATIONS,
	USER_PROXY_MISMATCH_MESSAGE
} from '#lib/internals/governance/userProxy.js';
import {
	contractAddress,
	encodingLayerWrite,
	encodingWrite,
	placeholderContracts,
	realAbi
} from '../mocks/realAbis.js';

const MOCK_ACCOUNT = '0x1234567890123456789012345678901234567890' as Address;
const GOVERNANCE = '0x807def5e7d057df05c796f4bc75c3fe82bd6eee1' as Address;
// The account's real CREATE2 proxy, which the flow computes and the RPC confirms
const PROXY = computeUserProxyAddress(GOVERNANCE, USER_PROXY_IMPLEMENTATIONS[1]!, MOCK_ACCOUNT);
const ROGUE = '0x9999999999999999999999999999999999999999' as Address;
const MOCK_TX_HASH =
	'0xabcdef1234567890abcdef1234567890abcdef1234567890abcdef1234567890' as `0x${string}`;

const PERMIT = {
	deadline: 1_760_086_400n,
	v: 28,
	r: `0x${'11'.repeat(32)}`,
	s: `0x${'22'.repeat(32)}`
};

// Runtime bytecode of a deployed minimal-proxy clone. The real UserProxy is a
// clone of exactly this shape: it forwards everything and exposes no getters.
const CLONE_BYTECODE =
	'0x363d3d373d3d3d363d73bebebebebebebebebebebebebebebebebebebebe5af43d82803e903d91602b57fd5bf3';

let reportedProxy: Address;
// Whether the account signs with its own key (isPlainAccount), and whether
// its wallet has already failed to sign a permit
let plainAccount: boolean;
let signsPermits: boolean;
let mockSignPermit: ReturnType<typeof vi.fn>;
let mockWrite: ReturnType<typeof vi.fn>;
let write: Write;
let mockReadContract: ReturnType<typeof vi.fn>;
let mockWriteContract: ReturnType<typeof vi.fn>;
let mockGetBytecode: ReturnType<typeof vi.fn>;

async function buildSteps(amount = 100n * 10n ** 18n) {
	const { getStakeLqtySteps } = await import('#lib/internals/recipes/stake.js');
	const request: StakeLqtyRequest = {
		recipeId: 'stakeLqty',
		account: MOCK_ACCOUNT,
		amount
	};
	return getStakeLqtySteps(request);
}

describe('Stake LQTY flow — staking proxy detection', () => {
	beforeEach(async () => {
		vi.clearAllMocks();
		vi.resetModules();
		reportedProxy = PROXY;
		plainAccount = false;
		signsPermits = true;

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

		vi.doMock('viem/actions', async (importOriginal) => ({
			...(await importOriginal<typeof import('viem/actions')>()),
			waitForTransactionReceipt: vi.fn().mockResolvedValue({ status: 'success' })
		}));
		vi.doMock('@wagmi/core', () => ({
			getBlockNumber: async () => 1n,
			getBlock: async () => ({
				number: 1n,
				hash: '0x0000000000000000000000000000000000000000000000000000000000000001'
			}),
			getClient: () => undefined,
			readContract: mockReadContract,
			readContracts: vi.fn(),
			writeContract: encodingWrite(mockWriteContract),
			getBytecode: mockGetBytecode
		}));

		vi.doMock('#lib/internals/web3/index.js', () => ({
			wagmiConfig: { getClient: () => ({}) },
			...placeholderContracts(),
			getProtocolContract: vi.fn((name: string) => ({
				address: name === 'Governance' ? GOVERNANCE : contractAddress(name),
				abi: realAbi(name)
			}))
		}));

		mockSignPermit = vi.fn().mockResolvedValue(PERMIT);
		vi.doMock('#lib/internals/recipes/permit.js', () => ({
			signPermit: mockSignPermit,
			walletSignsPermits: () => signsPermits
		}));
		mockWrite = vi.fn().mockResolvedValue(MOCK_TX_HASH);
		// The write a step is handed, in place of the layer's own, and the
		// layer's answer to who signs, as the recipe imports it: the rest of
		// the layer is its own
		write = encodingLayerWrite(mockWrite) as unknown as Write;
		vi.doMock('#lib/web3state/index.js', async (importOriginal) => ({
			...(await importOriginal<typeof import('#lib/web3state/index.js')>()),
			isPlainAccount: async () => plainAccount
		}));

		vi.doMock('#lib/internals/web3/env', () => ({
			CHAIN_CONFIG: { id: 1, name: 'Ethereum' },
			LIQUITY_GOVERNANCE_URL: ''
		}));
		vi.doMock('#lib/internals/graphql/client.js', () => ({ graphQuery: vi.fn() }));
		await tellSending();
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

	it('checks bytecode rather than calling a method on the proxy, at the block the reads are made at', async () => {
		mockGetBytecode.mockResolvedValue(CLONE_BYTECODE);

		await buildSteps();

		// The head this test's chain reports is block 1: asked for `latest`, a
		// node may answer from before the transaction that deployed the proxy
		expect(mockGetBytecode).toHaveBeenCalledWith(
			expect.anything(),
			expect.objectContaining({ address: PROXY, chainId: 1, blockNumber: 1n })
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

		const { describeFlowStartError } = await import('#lib/internals/recipes/startError.js');
		expect(describeFlowStartError(new Error(USER_PROXY_MISMATCH_MESSAGE))).toMatch(
			/^Staking is blocked: your RPC reported a different governance proxy address/
		);
	});

	it('approves LQTY to the computed proxy for a contract account', async () => {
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
	// Decision P11: a plain account signs a permit and stakes in one
	// transaction; depositLQTYViaPermit deploys the proxy itself
	describe('with a permit', () => {
		const noAllowance = () =>
			mockReadContract.mockImplementation(
				async (_config: unknown, params: { functionName: string }) => {
					if (params.functionName === 'deriveUserProxyAddress') return reportedProxy;
					if (params.functionName === 'allowance') return 0n;
					throw new Error(`unexpected read: ${params.functionName}`);
				}
			);

		it('signs and stakes in one step for a plain account, with no approval or proxy deploy', async () => {
			plainAccount = true;
			mockGetBytecode.mockResolvedValue(undefined);
			noAllowance();

			const steps = await buildSteps(250n * 10n ** 18n);
			expect(steps.map((s) => [s.id, s.label])).toEqual([['signAndStake', 'Sign & stake']]);
			expect(mockSignPermit).not.toHaveBeenCalled();

			await steps[0]!.send(write);
			expect(mockSignPermit).toHaveBeenCalledWith({
				account: MOCK_ACCOUNT,
				token: contractAddress('LqtyToken'),
				spender: PROXY,
				value: 250n * 10n ** 18n
			});
			expect(mockWrite).toHaveBeenCalledTimes(1);
			expect(mockWrite.mock.calls[0]![0]).toMatchObject({
				address: GOVERNANCE,
				account: MOCK_ACCOUNT,
				functionName: 'depositLQTYViaPermit',
				args: [
					250n * 10n ** 18n,
					{ owner: MOCK_ACCOUNT, spender: PROXY, value: 250n * 10n ** 18n, ...PERMIT }
				]
			});
		});

		it('sends nothing when the wallet refuses to sign', async () => {
			plainAccount = true;
			mockGetBytecode.mockResolvedValue(CLONE_BYTECODE);
			noAllowance();
			mockSignPermit.mockRejectedValue(new Error('Rejected'));

			const [step] = await buildSteps();
			await expect(step!.send(write)).rejects.toThrow('Rejected');
			expect(mockWrite).not.toHaveBeenCalled();
		});

		it('deploys, approves and stakes for a Safe or other contract account', async () => {
			plainAccount = false;
			mockGetBytecode.mockResolvedValue(undefined);
			noAllowance();

			const steps = await buildSteps();
			expect(steps.map((s) => s.id)).toEqual(['deployProxy', 'approve', 'stake']);
		});

		// Each step is a contract call of its own, encoded against the real ABI by
		// the writeContract mock: a wrong name or argument fails here
		it('sends the deploy, the approval and the stake as three calls for a contract account', async () => {
			plainAccount = false;
			mockGetBytecode.mockResolvedValue(undefined);
			noAllowance();

			const steps = await buildSteps(250n * 10n ** 18n);
			for (const step of steps) await step.send(write);

			expect(
				mockWrite.mock.calls.map(([call]) => [call.address, call.functionName, call.args])
			).toEqual([
				[GOVERNANCE, 'deployUserProxy', undefined],
				[contractAddress('LqtyToken'), 'approve', [PROXY, 250n * 10n ** 18n]],
				[GOVERNANCE, 'depositLQTY', [250n * 10n ** 18n]]
			]);
		});

		it("approves in a transaction once the wallet couldn't sign a permit", async () => {
			plainAccount = true;
			signsPermits = false;
			mockGetBytecode.mockResolvedValue(CLONE_BYTECODE);
			noAllowance();

			const steps = await buildSteps();
			expect(steps.map((s) => s.id)).toEqual(['approve', 'stake']);
		});

		it('asks for no permit when the allowance already covers the stake', async () => {
			plainAccount = true;
			mockGetBytecode.mockResolvedValue(undefined);

			const steps = await buildSteps();
			expect(steps.map((s) => s.id)).toEqual(['deployProxy', 'stake']);
			expect(mockSignPermit).not.toHaveBeenCalled();
		});
	});
});

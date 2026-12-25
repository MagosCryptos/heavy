import { describe, it, expect, beforeEach, vi, afterEach } from 'vitest';
import type { WriteContract } from '#lib/web3state/index.js';
import { decodeFunctionData } from 'viem';
import { Governance as GovernanceAbi } from '../../src/lib/internals/abi/Governance.js';
import type { UnstakeLqtyRequest } from '#lib/internals/recipes/types.js';
import type { Address } from '#lib/types/index.js';
import { standInWriteContract, placeholderContracts } from '../mocks/realAbis.js';

const MOCK_ACCOUNT = '0x1234567890123456789012345678901234567890' as Address;
const MOCK_TX_HASH =
	'0xabcdef1234567890abcdef1234567890abcdef1234567890abcdef1234567890' as `0x${string}`;

// Initiative addresses (lowercase, as produced by candidate normalization)
const INIT_A = '0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa' as Address;
const INIT_B = '0xbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb' as Address;

// Governance.getInitiativeState status codes
const STATUS_CLAIMABLE = 3;
const STATUS_DISABLED = 6;

let mockReadContract: ReturnType<typeof vi.fn>;
let mockReadContracts: ReturnType<typeof vi.fn>;
let mockWriteContract: ReturnType<typeof vi.fn>;
// What a step's `send` is handed here in place of the one its transaction would
// hand it: the call, checked against its ABI, goes to the test's mock
let writeContract: WriteContract;
let mockGetBytecode: ReturnType<typeof vi.fn>;
let mockGraphqlRequest: ReturnType<typeof vi.fn>;

// userStates return: [unallocatedLQTY, unallocatedOffset, allocatedLQTY, allocatedOffset]
function mockUserStates(unallocated: bigint, allocated: bigint) {
	mockReadContract.mockResolvedValueOnce([unallocated, 0n, allocated, 0n]);
}

// lqtyAllocatedByUserToInitiative return: [voteLQTY, voteOffset, vetoLQTY, vetoOffset]
function allocation(voteLQTY: bigint, vetoLQTY: bigint) {
	return { status: 'success', result: [voteLQTY, 0n, vetoLQTY, 0n] };
}

// getInitiativeState return (allowFailure: true — status/result entries)
function initiativeState(status: number) {
	return { status: 'success', result: [status, 0n, 0n] };
}

function mockSubgraph({
	globalInitiatives = [] as string[],
	historyInitiatives = [] as string[],
	fail = false
} = {}) {
	mockGraphqlRequest.mockImplementation(async (query: unknown) => {
		if (fail) throw new Error('subgraph down');
		const q = String(query);
		if (q.includes('GovernanceGlobalData')) {
			return {
				governanceInitiatives: globalInitiatives.map((id) => ({ id })),
				governanceVotingPower: null
			};
		}
		if (q.includes('UserAllocationHistory')) {
			return {
				governanceAllocations: historyInitiatives.map((id) => ({
					epoch: '1',
					initiative: { id },
					voteLQTY: '0',
					vetoLQTY: '0',
					voteOffset: '0',
					vetoOffset: '0'
				}))
			};
		}
		throw new Error(`unexpected query: ${q.slice(0, 80)}`);
	});
}

// decodeFunctionData checksums addresses; lowercase them to match fixtures
function lowercased(value: unknown): unknown {
	if (typeof value === 'string') return value.toLowerCase();
	if (Array.isArray(value)) return value.map(lowercased);
	return value;
}

function decodeInputs(inputs: `0x${string}`[]) {
	return inputs.map((data) => {
		const decoded = decodeFunctionData({ abi: GovernanceAbi, data });
		return { functionName: decoded.functionName, args: lowercased(decoded.args) };
	});
}

describe('Unstake LQTY Flow Integration', () => {
	beforeEach(async () => {
		vi.clearAllMocks();
		vi.resetModules();

		mockReadContract = vi.fn();
		mockReadContracts = vi.fn();
		mockWriteContract = vi.fn().mockResolvedValue(MOCK_TX_HASH);
		writeContract = standInWriteContract(mockWriteContract);
		// Default: the staking proxy already exists (a returning staker), and the
		// account signs with its own key: it has no code
		mockGetBytecode = vi.fn(async (_config: unknown, { address }: { address: Address }) =>
			address === MOCK_ACCOUNT ? undefined : '0x363d3d37363d34f0'
		);
		mockGraphqlRequest = vi.fn();

		vi.doMock('viem/actions', async (importOriginal) => ({
			...(await importOriginal<typeof import('viem/actions')>()),
			waitForTransactionReceipt: vi.fn().mockResolvedValue({ status: 'success' })
		}));
		vi.doMock('@wagmi/core', () => ({
			readContract: mockReadContract,
			readContracts: mockReadContracts,
			getBlockNumber: vi.fn().mockResolvedValue(0n),
			getBlock: vi.fn().mockResolvedValue({
				number: 0n,
				hash: '0x0000000000000000000000000000000000000000000000000000000000000001'
			}),
			getClient: vi.fn(),
			getBytecode: mockGetBytecode
		}));

		vi.doMock('#lib/internals/web3/index.js', () => ({
			wagmiConfig: { chains: [], getClient: () => ({}) },
			...placeholderContracts()
		}));

		vi.doMock('#lib/internals/web3/env.js', () => ({
			CHAIN_CONFIG: { id: 1, name: 'Ethereum' },
			LIQUITY_GOVERNANCE_URL: ''
		}));

		vi.doMock('#lib/internals/graphql/client.js', () => ({
			graphQuery: mockGraphqlRequest
		}));
	});

	afterEach(() => {
		vi.resetModules();
	});

	async function executeUnstake(amount: bigint) {
		const { getUnstakeLqtySteps } = await import('#lib/internals/recipes/stake.js');
		const request: UnstakeLqtyRequest = {
			recipeId: 'unstakeLqty',
			account: MOCK_ACCOUNT,
			amount
		};
		const steps = await getUnstakeLqtySteps(request);
		expect(steps).toHaveLength(1);
		expect(steps[0]!.id).toBe('unstake');
		return steps[0]!.send(writeContract);
	}

	describe('direct withdrawal (no allocation handling)', () => {
		it('withdraws directly when the user has no allocations', async () => {
			mockUserStates(500n, 0n);
			mockSubgraph({ globalInitiatives: [INIT_A] });
			mockReadContracts.mockResolvedValueOnce([allocation(0n, 0n)]);

			const hash = await executeUnstake(300n);

			expect(hash).toBe(MOCK_TX_HASH);
			expect(mockWriteContract).toHaveBeenCalledTimes(1);
			const call = mockWriteContract.mock.calls[0]![0];
			expect(call.functionName).toBe('withdrawLQTY');
			expect(call.args).toEqual([300n]);
			// A plain withdrawal asks for no more gas than any write gets
			expect(mockWriteContract.mock.calls[0]).toHaveLength(1);
		});

		it('withdraws directly when unallocated LQTY covers the amount despite allocations', async () => {
			mockUserStates(500n, 100n);
			mockSubgraph({ globalInitiatives: [INIT_A] });
			mockReadContracts.mockResolvedValueOnce([allocation(100n, 0n)]);

			await executeUnstake(300n);

			const call = mockWriteContract.mock.calls[0]![0];
			expect(call.functionName).toBe('withdrawLQTY');
			expect(call.args).toEqual([300n]);
		});
	});

	describe('full unstake', () => {
		it('resets all allocations and withdraws in a single multiDelegateCall', async () => {
			mockUserStates(100n, 500n); // staked = 600
			mockSubgraph({ globalInitiatives: [INIT_A], historyInitiatives: [INIT_B] });
			mockReadContracts.mockResolvedValueOnce([allocation(400n, 0n), allocation(0n, 100n)]);

			await executeUnstake(600n);

			const call = mockWriteContract.mock.calls[0]![0];
			expect(call.functionName).toBe('multiDelegateCall');
			const [reset, withdraw] = decodeInputs(call.args[0]);
			expect(reset!.functionName).toBe('resetAllocations');
			expect(reset!.args).toEqual([[INIT_A, INIT_B], true]);
			expect(withdraw!.functionName).toBe('withdrawLQTY');
			expect(withdraw!.args).toEqual([600n]);
			// Resetting runs each initiative's hook, as a vote does
			expect(mockWriteContract.mock.calls[0]![1]).toEqual({ minGasHeadroom: 500_000n });
		});
	});

	describe('partial unstake', () => {
		it('only resets when all allocated initiatives are inactive', async () => {
			mockUserStates(100n, 500n); // staked = 600
			mockSubgraph({ globalInitiatives: [INIT_A] });
			mockReadContracts
				.mockResolvedValueOnce([allocation(500n, 0n)]) // allocations
				.mockResolvedValueOnce([initiativeState(STATUS_DISABLED)]); // states

			await executeUnstake(300n);

			const call = mockWriteContract.mock.calls[0]![0];
			expect(call.functionName).toBe('multiDelegateCall');
			const [reset, withdraw] = decodeInputs(call.args[0]);
			expect(reset!.functionName).toBe('resetAllocations');
			expect(reset!.args).toEqual([[INIT_A], true]);
			expect(withdraw!.args).toEqual([300n]);
		});

		it('re-allocates active initiatives scaled down to the remaining stake', async () => {
			mockUserStates(0n, 1000n); // staked = 1000
			mockSubgraph({ globalInitiatives: [INIT_A, INIT_B] });
			mockReadContracts
				.mockResolvedValueOnce([allocation(600n, 0n), allocation(0n, 400n)])
				.mockResolvedValueOnce([
					initiativeState(STATUS_CLAIMABLE),
					initiativeState(STATUS_CLAIMABLE)
				]);

			await executeUnstake(500n); // remaining stake 500 < active total 1000 -> scale by 1/2

			const call = mockWriteContract.mock.calls[0]![0];
			expect(call.functionName).toBe('multiDelegateCall');
			const [allocate, withdraw] = decodeInputs(call.args[0]);
			expect(allocate!.functionName).toBe('allocateLQTY');
			expect(allocate!.args).toEqual([
				[INIT_A, INIT_B], // reset all allocated
				[INIT_A, INIT_B], // re-allocate active
				[300n, 0n], // A votes scaled 600 -> 300
				[0n, 200n] // B vetoes scaled 400 -> 200
			]);
			expect(withdraw!.args).toEqual([500n]);
		});

		it('keeps active allocations unscaled when they fit the remaining stake', async () => {
			mockUserStates(0n, 1000n); // staked = 1000
			mockSubgraph({ globalInitiatives: [INIT_A, INIT_B] });
			mockReadContracts
				.mockResolvedValueOnce([allocation(300n, 0n), allocation(700n, 0n)])
				.mockResolvedValueOnce([
					initiativeState(STATUS_CLAIMABLE), // A active
					initiativeState(STATUS_DISABLED) // B inactive
				]);

			await executeUnstake(400n); // remaining 600 >= active total 300 -> no scaling

			const call = mockWriteContract.mock.calls[0]![0];
			const [allocate] = decodeInputs(call.args[0]);
			expect(allocate!.functionName).toBe('allocateLQTY');
			expect(allocate!.args).toEqual([
				[INIT_A, INIT_B], // reset includes the disabled initiative
				[INIT_A], // only the active one is re-allocated
				[300n],
				[0n]
			]);
		});

		it('falls back to reset-only when every allocation scales to zero', async () => {
			mockUserStates(0n, 1000n); // staked = 1000
			mockSubgraph({ globalInitiatives: [INIT_A, INIT_B] });
			mockReadContracts
				.mockResolvedValueOnce([allocation(600n, 0n), allocation(0n, 400n)])
				.mockResolvedValueOnce([
					initiativeState(STATUS_CLAIMABLE),
					initiativeState(STATUS_CLAIMABLE)
				]);

			await executeUnstake(999n); // remaining stake 1 -> both scale to 0

			const call = mockWriteContract.mock.calls[0]![0];
			expect(call.functionName).toBe('multiDelegateCall');
			const [reset, withdraw] = decodeInputs(call.args[0]);
			// allocateLQTY with zero amounts would revert ("voting nothing")
			expect(reset!.functionName).toBe('resetAllocations');
			expect(reset!.args).toEqual([[INIT_A, INIT_B], true]);
			expect(withdraw!.args).toEqual([999n]);
		});

		it('drops individual allocations that scale to zero', async () => {
			mockUserStates(0n, 1000n); // staked = 1000
			mockSubgraph({ globalInitiatives: [INIT_A, INIT_B] });
			mockReadContracts
				.mockResolvedValueOnce([allocation(999n, 0n), allocation(1n, 0n)])
				.mockResolvedValueOnce([
					initiativeState(STATUS_CLAIMABLE),
					initiativeState(STATUS_CLAIMABLE)
				]);

			await executeUnstake(500n); // B scales to (1*500)/1000 = 0 -> dropped

			const call = mockWriteContract.mock.calls[0]![0];
			const [allocate] = decodeInputs(call.args[0]);
			expect(allocate!.functionName).toBe('allocateLQTY');
			expect(allocate!.args).toEqual([
				[INIT_A, INIT_B], // both still reset
				[INIT_A], // only A re-allocated
				[499n],
				[0n]
			]);
		});

		it('throws when the amount exceeds the staked balance', async () => {
			mockUserStates(100n, 500n); // staked = 600
			mockSubgraph({ globalInitiatives: [INIT_A] });

			await expect(executeUnstake(700n)).rejects.toThrow(/exceeds your staked/i);
			expect(mockWriteContract).not.toHaveBeenCalled();
		});

		it('throws when initiative states cannot be fetched', async () => {
			mockUserStates(100n, 500n);
			mockSubgraph({ globalInitiatives: [INIT_A] });
			mockReadContracts
				.mockResolvedValueOnce([allocation(500n, 0n)])
				.mockResolvedValueOnce([{ status: 'failure', error: new Error('rpc') }]);

			await expect(executeUnstake(300n)).rejects.toThrow(/Initiative states could not be fetched/);
			expect(mockWriteContract).not.toHaveBeenCalled();
		});
	});

	describe('degraded mode (allocation data unavailable)', () => {
		it('throws when the user has allocations and unallocated LQTY is insufficient', async () => {
			mockUserStates(100n, 500n);
			mockSubgraph({ fail: true });

			await expect(executeUnstake(300n)).rejects.toThrow(
				/voting allocations could not be fetched/i
			);
			expect(mockWriteContract).not.toHaveBeenCalled();
		});

		it('withdraws directly when unallocated LQTY covers the amount', async () => {
			mockUserStates(500n, 100n);
			mockSubgraph({ fail: true });

			await executeUnstake(300n);

			const call = mockWriteContract.mock.calls[0]![0];
			expect(call.functionName).toBe('withdrawLQTY');
			expect(call.args).toEqual([300n]);
		});

		it('treats an on-chain allocation read failure as unavailable data', async () => {
			mockUserStates(100n, 500n);
			mockSubgraph({ globalInitiatives: [INIT_A] });
			mockReadContracts.mockRejectedValueOnce(new Error('rpc down'));

			await expect(executeUnstake(300n)).rejects.toThrow(
				/voting allocations could not be fetched/i
			);
		});

		it('throws when allocated LQTY exists but no allocation is found in candidates', async () => {
			// Allocation lives on an initiative missing from every source:
			// a bare withdraw would revert on-chain, so the flow must refuse.
			mockUserStates(100n, 500n);
			mockSubgraph({ globalInitiatives: [INIT_A] });
			mockReadContracts.mockResolvedValueOnce([allocation(0n, 0n)]);

			await expect(executeUnstake(300n)).rejects.toThrow(
				/voting allocations could not be fetched/i
			);
		});
	});
});

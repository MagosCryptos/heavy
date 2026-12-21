import { describe, it, expect, beforeEach, vi, afterEach } from 'vitest';
import { tellSending } from '../mocks/sending.js';
import type { AllocateVotingPowerRequest } from '#lib/internals/recipes/types.js';
import type { Address } from '#lib/types/index.js';
import { encodingWrite, placeholderContracts } from '../mocks/realAbis.js';

const MOCK_ACCOUNT = '0x1234567890123456789012345678901234567890' as Address;
const MOCK_TX_HASH =
	'0xabcdef1234567890abcdef1234567890abcdef1234567890abcdef1234567890' as `0x${string}`;

const INIT_A = '0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa' as Address;
const INIT_B = '0xbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb' as Address;
const INIT_C = '0xcccccccccccccccccccccccccccccccccccccccc' as Address;

let mockReadContract: ReturnType<typeof vi.fn>;
let mockReadContracts: ReturnType<typeof vi.fn>;
let mockWriteContract: ReturnType<typeof vi.fn>;
let mockEstimateGas: ReturnType<typeof vi.fn>;
let mockGraphqlRequest: ReturnType<typeof vi.fn>;

const MOCK_GAS_ESTIMATE = 200000n;
const GAS_MIN_HEADROOM = 500000n;

// lqtyAllocatedByUserToInitiative return: [voteLQTY, voteOffset, vetoLQTY, vetoOffset]
function allocation(voteLQTY: bigint, vetoLQTY: bigint) {
	return { status: 'success', result: [voteLQTY, 0n, vetoLQTY, 0n] };
}

function mockSubgraph({
	globalInitiatives = [] as string[],
	historyInitiatives = [] as string[],
	unregisteredInitiatives = [] as string[],
	fail = false
} = {}) {
	mockGraphqlRequest.mockImplementation(async (query: unknown) => {
		if (fail) throw new Error('subgraph down');
		const q = String(query);
		if (q.includes('GovernanceGlobalData')) {
			return {
				governanceInitiatives: globalInitiatives.map((id) => ({
					id,
					registered: !unregisteredInitiatives.includes(id)
				})),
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

describe('Allocate Voting Power Flow Integration', () => {
	beforeEach(async () => {
		vi.clearAllMocks();
		vi.resetModules();

		mockReadContract = vi.fn();
		mockReadContracts = vi.fn();
		mockWriteContract = vi.fn().mockResolvedValue(MOCK_TX_HASH);
		mockEstimateGas = vi.fn().mockResolvedValue(MOCK_GAS_ESTIMATE);
		mockGraphqlRequest = vi.fn();

		// userStates for getAllocateVotingPowerSteps' staked-LQTY read
		mockReadContract.mockResolvedValue([100n, 0n, 900n, 0n]);

		vi.doMock('viem/actions', async (importOriginal) => ({
			...(await importOriginal<typeof import('viem/actions')>()),
			waitForTransactionReceipt: vi.fn().mockResolvedValue({ status: 'success' })
		}));
		vi.doMock('@wagmi/core', () => ({
			readContract: mockReadContract,
			readContracts: mockReadContracts,
			writeContract: encodingWrite(mockWriteContract),
			// The layer simulates every write first; these pass it through
			simulateContract: vi.fn().mockResolvedValue({ result: undefined, request: {} }),
			getBlockNumber: vi.fn().mockResolvedValue(0n),
			getBlock: vi.fn().mockResolvedValue({
				number: 0n,
				hash: '0x0000000000000000000000000000000000000000000000000000000000000001'
			}),
			getClient: vi.fn(),
			// No code: the account signs with its own key, so gas is estimated for it
			getBytecode: async () => undefined,
			estimateGas: mockEstimateGas
		}));

		vi.doMock('#lib/internals/web3/index.js', () => ({
			wagmiConfig: { getClient: () => ({}) },
			...placeholderContracts()
		}));

		vi.doMock('#lib/internals/web3/env.js', () => ({
			CHAIN_CONFIG: { id: 1, name: 'Ethereum' },
			LIQUITY_GOVERNANCE_URL: ''
		}));

		vi.doMock('#lib/internals/graphql/client.js', () => ({
			graphQuery: mockGraphqlRequest
		}));
		await tellSending();
	});

	afterEach(() => {
		vi.doUnmock('#lib/internals/governance/api.js');
		vi.resetModules();
	});

	async function executeAllocate(overrides: Partial<AllocateVotingPowerRequest> = {}) {
		const { getAllocateVotingPowerSteps } = await import('#lib/internals/recipes/governance.js');
		const request: AllocateVotingPowerRequest = {
			recipeId: 'allocateVotingPower',
			account: MOCK_ACCOUNT,
			initiativesToReset: [],
			allocations: [{ initiative: INIT_A, vote: 'for', amount: 100n }],
			...overrides
		};
		const steps = await getAllocateVotingPowerSteps(request);
		expect(steps).toHaveLength(1);
		expect(steps[0]!.id).toBe('allocateVotingPower');
		const hash = await steps[0]!.send();
		expect(hash).toBe(MOCK_TX_HASH);
		return mockWriteContract.mock.calls[0]![1];
	}

	it('resets an allocation on an unregistered initiative found via allocation history', async () => {
		// INIT_B no longer appears in the current initiative list (unregistered)
		// but the user still has LQTY allocated to it on-chain. Missing it in
		// the reset list makes allocateLQTY revert — the drift-window fix.
		mockSubgraph({ globalInitiatives: [INIT_A], historyInitiatives: [INIT_B] });
		mockReadContracts.mockResolvedValueOnce([allocation(0n, 0n), allocation(200n, 0n)]);

		const call = await executeAllocate();

		expect(call.functionName).toBe('allocateLQTY');
		expect(call.args).toEqual([[INIT_B], [INIT_A], [100n], [0n]]);
		// gas = estimate + max(min headroom, estimate / 4)
		expect(call.gas).toBe(MOCK_GAS_ESTIMATE + GAS_MIN_HEADROOM);

		// on-chain check covered both candidates
		const contracts = mockReadContracts.mock.calls[0]![1].contracts;
		expect(contracts.map((c: { args: unknown[] }) => c.args)).toEqual([
			[MOCK_ACCOUNT, INIT_A],
			[MOCK_ACCOUNT, INIT_B]
		]);
	});

	it('resets a registered:false initiative with a non-zero allocation (display filtering must never leak into the reset path)', async () => {
		// The state object may hide unregistered initiatives from the UI, but the
		// reset-candidate union must keep including them or allocateLQTY
		// reverts on-chain — the exact bug fixed in the drift window
		mockSubgraph({ globalInitiatives: [INIT_A, INIT_B], unregisteredInitiatives: [INIT_B] });
		mockReadContracts.mockResolvedValueOnce([allocation(0n, 0n), allocation(200n, 0n)]);

		const call = await executeAllocate();

		expect(call.args[0]).toEqual([INIT_B]);
	});

	it('checks the initiatives being voted on for an existing allocation, even when the subgraph lists none of them', async () => {
		// An allocation left on INIT_B that the reset list misses makes allocateLQTY revert
		mockSubgraph({ globalInitiatives: [INIT_A] });
		// The caller's initiatives are read first, then the subgraph's
		mockReadContracts.mockResolvedValueOnce([allocation(30n, 0n), allocation(0n, 0n)]);

		const call = await executeAllocate({
			allocations: [{ initiative: INIT_B, vote: 'for', amount: 100n }]
		});

		const contracts = mockReadContracts.mock.calls[0]![1].contracts;
		expect(contracts.map((c: { args: unknown[] }) => c.args)).toEqual([
			[MOCK_ACCOUNT, INIT_B],
			[MOCK_ACCOUNT, INIT_A]
		]);
		expect(call.args).toEqual([[INIT_B], [INIT_B], [100n], [0n]]);
	});

	it('only resets initiatives with non-zero on-chain allocations', async () => {
		mockSubgraph({ globalInitiatives: [INIT_A, INIT_B, INIT_C] });
		mockReadContracts.mockResolvedValueOnce([
			allocation(50n, 0n),
			allocation(0n, 0n),
			allocation(0n, 75n) // vetoes count too
		]);

		const call = await executeAllocate();

		expect(call.args[0]).toEqual([INIT_A, INIT_C]);
	});

	it('aborts when remote sources are down instead of risking an incomplete reset list', async () => {
		mockSubgraph({ fail: true });

		const { getAllocateVotingPowerSteps } = await import('#lib/internals/recipes/governance.js');
		const steps = await getAllocateVotingPowerSteps({
			recipeId: 'allocateVotingPower',
			account: MOCK_ACCOUNT,
			initiativesToReset: [INIT_C],
			allocations: [{ initiative: INIT_A, vote: 'for', amount: 100n }]
		});

		await expect(steps[0]!.send()).rejects.toThrow(/voting allocations could not be fetched/i);
		expect(mockWriteContract).not.toHaveBeenCalled();
	});

	it('uses relative headroom when 25% of the estimate exceeds the minimum', async () => {
		mockSubgraph({ globalInitiatives: [INIT_A] });
		mockReadContracts.mockResolvedValueOnce([allocation(0n, 0n)]);
		mockEstimateGas.mockResolvedValueOnce(4000000n);

		const call = await executeAllocate();

		expect(call.gas).toBe(4000000n + 1000000n);
	});

	// The simulation is what catches a revert, before the wallet is asked
	it('leaves gas to the wallet when only the estimate fails', async () => {
		mockSubgraph({ globalInitiatives: [INIT_A] });
		mockReadContracts.mockResolvedValueOnce([allocation(0n, 0n)]);
		mockEstimateGas.mockRejectedValueOnce(new Error('RPC down'));

		const call = await executeAllocate();

		expect(call).not.toHaveProperty('gas');
	});

	it('dedupes candidates across sources case-insensitively', async () => {
		const upper = INIT_A.replace('0xa', '0xA') as Address;
		mockSubgraph({ globalInitiatives: [upper], historyInitiatives: [INIT_A] });
		mockReadContracts.mockResolvedValueOnce([allocation(10n, 0n)]);

		await executeAllocate({ initiativesToReset: [upper] });

		const contracts = mockReadContracts.mock.calls[0]![1].contracts;
		expect(contracts).toHaveLength(1);
		expect(contracts[0].args[1]).toBe(INIT_A);
	});

	it("takes the governance API's list as a source when the subgraph is down", async () => {
		mockSubgraph({ fail: true });
		vi.doMock('#lib/internals/governance/api.js', () => ({
			fetchApiInitiatives: async () => ({ [INIT_B]: {} })
		}));
		mockReadContracts.mockResolvedValueOnce([allocation(0n, 0n), allocation(200n, 0n)]);

		const call = await executeAllocate();

		expect(call.args).toEqual([[INIT_B], [INIT_A], [100n], [0n]]);
	});

	it('sends an empty reset list when the user has no allocations anywhere', async () => {
		mockSubgraph({ globalInitiatives: [INIT_A, INIT_B] });
		mockReadContracts.mockResolvedValueOnce([allocation(0n, 0n), allocation(0n, 0n)]);

		const call = await executeAllocate();

		expect(call.args).toEqual([[], [INIT_A], [100n], [0n]]);
	});

	it('supports a pure reset (no new allocations)', async () => {
		mockSubgraph({ globalInitiatives: [INIT_A] });
		mockReadContracts.mockResolvedValueOnce([allocation(100n, 0n)]);

		const call = await executeAllocate({ allocations: [] });

		expect(call.args).toEqual([[INIT_A], [], [], []]);
	});

	it('drops an allocation of nothing, which allocateLQTY rejects as "voting nothing"', async () => {
		mockSubgraph({ globalInitiatives: [INIT_A, INIT_B, INIT_C] });
		mockReadContracts.mockResolvedValueOnce([
			allocation(0n, 0n),
			allocation(0n, 0n),
			allocation(0n, 0n)
		]);

		const call = await executeAllocate({
			allocations: [
				{ initiative: INIT_A, vote: 'for', amount: 100n },
				{ initiative: INIT_B, vote: 'for', amount: 0n },
				{ initiative: INIT_C, vote: 'against', amount: 50n }
			]
		});

		expect(call.args).toEqual([[], [INIT_A, INIT_C], [100n, 0n], [0n, 50n]]);
	});

	it('propagates on-chain allocation read failures instead of sending a partial reset list', async () => {
		mockSubgraph({ globalInitiatives: [INIT_A] });
		mockReadContracts.mockRejectedValueOnce(new Error('rpc down'));

		const { getAllocateVotingPowerSteps } = await import('#lib/internals/recipes/governance.js');
		const steps = await getAllocateVotingPowerSteps({
			recipeId: 'allocateVotingPower',
			account: MOCK_ACCOUNT,
			initiativesToReset: [],
			allocations: [{ initiative: INIT_A, vote: 'for', amount: 100n }]
		});

		await expect(steps[0]!.send()).rejects.toThrow('rpc down');
		expect(mockWriteContract).not.toHaveBeenCalled();
	});
});

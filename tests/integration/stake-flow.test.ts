import { describe, it, expect, beforeEach, vi, afterEach } from 'vitest';
import { decodeFunctionData } from 'viem';
import { Governance as GovernanceAbi } from '../../src/lib/internals/abi/Governance.js';
import type { UnstakeLqtyRequest } from '#lib/transactions/types.js';
import type { Address, InitiativeStatus } from '#lib/types/index.js';
import { contractAddress, encodingWrite, placeholderContracts } from '../mocks/realAbis.js';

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
					epoch: 1,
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
	beforeEach(() => {
		vi.clearAllMocks();
		vi.resetModules();

		mockReadContract = vi.fn();
		mockReadContracts = vi.fn();
		mockWriteContract = vi.fn().mockResolvedValue(MOCK_TX_HASH);
		// Default: the staking proxy already exists (a returning staker)
		mockGetBytecode = vi.fn().mockResolvedValue('0x363d3d37363d34f0');
		mockGraphqlRequest = vi.fn();

		vi.doMock('@wagmi/core', () => ({
			readContract: mockReadContract,
			readContracts: mockReadContracts,
			writeContract: encodingWrite(mockWriteContract),
			// sendChecked simulates every write first; these pass it through
			simulateContract: vi.fn().mockResolvedValue({ result: undefined, request: {} }),
			getBlockNumber: vi.fn().mockResolvedValue(0n),
			getBytecode: mockGetBytecode,
			waitForTransactionReceipt: vi.fn().mockResolvedValue({ status: 'success' })
		}));

		vi.doMock('#lib/internals/web3/index.js', () => ({
			CHAIN_CONFIG: { id: 1, name: 'Ethereum' },
			wagmiConfig: {},
			...placeholderContracts()
		}));

		vi.doMock('#lib/internals/web3/env.js', () => ({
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
		const { getUnstakeLqtySteps } = await import('#lib/transactions/flows/stake.js');
		const request: UnstakeLqtyRequest = {
			flowId: 'unstakeLqty',
			account: MOCK_ACCOUNT,
			amount
		};
		const steps = await getUnstakeLqtySteps(request);
		expect(steps).toHaveLength(1);
		expect(steps[0]!.id).toBe('unstake');
		return steps[0]!.execute();
	}

	describe('direct withdrawal (no allocation handling)', () => {
		it('withdraws directly when the user has no allocations', async () => {
			mockUserStates(500n, 0n);
			mockSubgraph({ globalInitiatives: [INIT_A] });
			mockReadContracts.mockResolvedValueOnce([allocation(0n, 0n)]);

			const hash = await executeUnstake(300n);

			expect(hash).toBe(MOCK_TX_HASH);
			expect(mockWriteContract).toHaveBeenCalledTimes(1);
			const call = mockWriteContract.mock.calls[0]![1];
			expect(call.functionName).toBe('withdrawLQTY');
			expect(call.args).toEqual([300n]);
		});

		it('withdraws directly when unallocated LQTY covers the amount despite allocations', async () => {
			mockUserStates(500n, 100n);
			mockSubgraph({ globalInitiatives: [INIT_A] });
			mockReadContracts.mockResolvedValueOnce([allocation(100n, 0n)]);

			await executeUnstake(300n);

			const call = mockWriteContract.mock.calls[0]![1];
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

			const call = mockWriteContract.mock.calls[0]![1];
			expect(call.functionName).toBe('multiDelegateCall');
			const [reset, withdraw] = decodeInputs(call.args[0]);
			expect(reset!.functionName).toBe('resetAllocations');
			expect(reset!.args).toEqual([[INIT_A, INIT_B], true]);
			expect(withdraw!.functionName).toBe('withdrawLQTY');
			expect(withdraw!.args).toEqual([600n]);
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

			const call = mockWriteContract.mock.calls[0]![1];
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

			const call = mockWriteContract.mock.calls[0]![1];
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

			const call = mockWriteContract.mock.calls[0]![1];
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

			const call = mockWriteContract.mock.calls[0]![1];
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

			const call = mockWriteContract.mock.calls[0]![1];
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

			const call = mockWriteContract.mock.calls[0]![1];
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

describe('calculateUnstakingStrategy', () => {
	beforeEach(() => {
		vi.resetModules();
		// Pure function, but the module graph pulls in these dependencies
		vi.doMock('@wagmi/core', () => ({
			readContract: vi.fn(),
			readContracts: vi.fn(),
			writeContract: vi.fn(),
			// sendChecked simulates every write first; these pass it through
			simulateContract: vi.fn().mockResolvedValue({ result: undefined, request: {} }),
			getBlockNumber: vi.fn().mockResolvedValue(0n),
			waitForTransactionReceipt: vi.fn()
		}));
		vi.doMock('#lib/internals/web3/index.js', () => ({
			wagmiConfig: {},
			getBranchContract: vi.fn(),
			getProtocolContract: vi.fn(() => ({ address: contractAddress('Governance'), abi: [] }))
		}));
		vi.doMock('#lib/internals/web3/env', () => ({ LIQUITY_GOVERNANCE_URL: '' }));
		vi.doMock('#lib/internals/graphql/client.js', () => ({}));
	});

	afterEach(() => {
		vi.resetModules();
	});

	function userStates(unallocated: bigint, allocated: bigint) {
		return {
			unallocatedLQTY: unallocated,
			unallocatedOffset: 0n,
			allocatedLQTY: allocated,
			allocatedOffset: 0n,
			stakedLQTY: unallocated + allocated,
			stakedOffset: 0n
		};
	}

	function alloc(initiative: Address, voteLQTY: bigint, vetoLQTY: bigint) {
		return { initiative, voteLQTY, voteOffset: 0n, vetoLQTY, vetoOffset: 0n };
	}

	it('needs nothing when there are no allocations', async () => {
		const { calculateUnstakingStrategy } = await import('#lib/transactions/flows/stake.js');
		const strategy = calculateUnstakingStrategy(userStates(500n, 0n), [], 300n, {});
		expect(strategy).toEqual({ kind: 'withdraw' });
	});

	it('needs nothing when unallocated LQTY covers the amount', async () => {
		const { calculateUnstakingStrategy } = await import('#lib/transactions/flows/stake.js');
		const strategy = calculateUnstakingStrategy(
			userStates(500n, 100n),
			[alloc(INIT_A, 100n, 0n)],
			300n,
			{ [INIT_A]: { status: 'claimable' } }
		);
		expect(strategy).toEqual({ kind: 'withdraw' });
	});

	it('needs reset only when no allocated initiative is active', async () => {
		const { calculateUnstakingStrategy } = await import('#lib/transactions/flows/stake.js');
		const strategy = calculateUnstakingStrategy(
			userStates(0n, 500n),
			[alloc(INIT_A, 500n, 0n)],
			300n,
			{ [INIT_A]: { status: 'disabled' } }
		);
		expect(strategy).toEqual({ kind: 'reset' });
	});

	it('treats an initiative with an unknown status as inactive', async () => {
		const { calculateUnstakingStrategy } = await import('#lib/transactions/flows/stake.js');
		const strategy = calculateUnstakingStrategy(
			userStates(0n, 500n),
			[alloc(INIT_A, 500n, 0n)],
			300n,
			{}
		);
		expect(strategy).toEqual({ kind: 'reset' });
	});

	it('scales allocations proportionally and preserves vote direction', async () => {
		const { calculateUnstakingStrategy } = await import('#lib/transactions/flows/stake.js');
		const strategy = calculateUnstakingStrategy(
			userStates(0n, 1000n),
			[alloc(INIT_A, 600n, 0n), alloc(INIT_B, 0n, 400n)],
			750n, // remaining 250, active total 1000 -> scale by 1/4
			{ [INIT_A]: { status: 'claimable' }, [INIT_B]: { status: 'claimable' } }
		);
		expect(strategy).toEqual({
			kind: 'reallocate',
			allocations: [
				{ initiative: INIT_A, vote: 'for', amount: 150n },
				{ initiative: INIT_B, vote: 'against', amount: 100n }
			]
		});
	});

	it('needs reset only when every allocation scales to zero', async () => {
		const { calculateUnstakingStrategy } = await import('#lib/transactions/flows/stake.js');
		const strategy = calculateUnstakingStrategy(
			userStates(0n, 1000n),
			[alloc(INIT_A, 600n, 0n), alloc(INIT_B, 0n, 400n)],
			999n, // remaining 1 -> both scale to 0
			{ [INIT_A]: { status: 'claimable' }, [INIT_B]: { status: 'claimable' } }
		);
		expect(strategy).toEqual({ kind: 'reset' });
	});

	// What the form tells the user before the wallet: the same decision, from
	// the stores' figures
	describe('unstakeVoteEffect', () => {
		const withAllocations = (unallocated: bigint, allocations: ReturnType<typeof alloc>[]) => ({
			...userStates(
				unallocated,
				allocations.reduce((sum, a) => sum + a.voteLQTY + a.vetoLQTY, 0n)
			),
			allocations
		});
		const open = {
			[INIT_A]: { status: 'claimable' },
			[INIT_B]: { status: 'claimable' }
		} as Record<Address, { status: InitiativeStatus }>;

		it('leaves the votes alone when there are none, or unallocated LQTY covers it', async () => {
			const { unstakeVoteEffect } = await import('#lib/transactions/flows/stake.js');

			expect(unstakeVoteEffect(withAllocations(500n, []), open, 300n)).toBe('none');
			expect(unstakeVoteEffect(withAllocations(300n, [alloc(INIT_A, 700n, 0n)]), open, 300n)).toBe(
				'none'
			);
		});

		it('resets every vote on a full unstake', async () => {
			const { unstakeVoteEffect } = await import('#lib/transactions/flows/stake.js');

			expect(unstakeVoteEffect(withAllocations(0n, [alloc(INIT_A, 700n, 0n)]), open, 700n)).toBe(
				'reset'
			);
		});

		it('casts them again on the initiatives still open', async () => {
			const { unstakeVoteEffect } = await import('#lib/transactions/flows/stake.js');
			const state = withAllocations(0n, [alloc(INIT_A, 600n, 0n), alloc(INIT_B, 0n, 400n)]);

			expect(unstakeVoteEffect(state, open, 500n)).toBe('recast');
			// Every initiative closed: nothing to cast again on
			expect(
				unstakeVoteEffect(
					state,
					{ [INIT_A]: { status: 'disabled' }, [INIT_B]: { status: 'disabled' } },
					500n
				)
			).toBe('reset');
		});

		it('does not claim to know while the initiatives’ states are unread', async () => {
			const { unstakeVoteEffect } = await import('#lib/transactions/flows/stake.js');

			expect(unstakeVoteEffect(withAllocations(0n, [alloc(INIT_A, 700n, 0n)]), {}, 300n)).toBe(
				'unknown'
			);
		});
	});
});

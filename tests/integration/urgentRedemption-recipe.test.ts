import { describe, it, expect, beforeEach, vi, afterEach } from 'vitest';
import type { WriteContract } from '#lib/web3state/index.js';
import type { UrgentRedemptionRequest } from '#lib/internals/recipes/types.js';
import type { Address } from '#lib/types/index.js';
import { contractAddress, standInWriteContract, placeholderContracts } from '../mocks/realAbis.js';

const MOCK_ACCOUNT = '0x1234567890123456789012345678901234567890' as Address;
const MOCK_TX_HASH =
	'0xabcdef1234567890abcdef1234567890abcdef1234567890abcdef1234567890' as `0x${string}`;

const ONE = 10n ** 18n;
const TROVE_IDS = [111n, 222n, 333n];

let mockReadContract: ReturnType<typeof vi.fn>;
let mockReadContracts: ReturnType<typeof vi.fn>;
let mockWriteContract: ReturnType<typeof vi.fn>;
// What a step's `send` is handed here in place of the one its transaction would
// hand it: the call, checked against its ABI, goes to the test's mock
let writeContract: WriteContract;

describe('Urgent Redemption Flow Integration', () => {
	beforeEach(async () => {
		vi.clearAllMocks();
		vi.resetModules();

		mockReadContract = vi.fn();
		mockReadContracts = vi.fn();
		mockWriteContract = vi.fn().mockResolvedValue(MOCK_TX_HASH);
		writeContract = standInWriteContract(mockWriteContract);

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
			getClient: vi.fn()
		}));

		vi.doMock('#lib/internals/web3/index.js', () => ({
			CHAIN_CONFIG: { id: 1, name: 'Ethereum' },
			wagmiConfig: { chains: [], getClient: () => ({}) },
			...placeholderContracts()
		}));
	});

	afterEach(() => {
		vi.resetModules();
	});

	function baseRequest(overrides: Partial<UrgentRedemptionRequest> = {}): UrgentRedemptionRequest {
		return {
			recipeId: 'urgentRedemption',
			account: MOCK_ACCOUNT,
			branchId: 1,
			boldAmount: 1000n * ONE,
			troveIds: TROVE_IDS,
			minCollateral: (99n * ONE) / 100n,
			...overrides
		};
	}

	// The TroveManager burns the BOLD from the caller (TroveManager.sol:931),
	// so an approval only costs the user a transaction
	it('redeems with no BOLD approval', async () => {
		mockReadContract.mockResolvedValue(0n); // no allowance at all

		const { getUrgentRedemptionSteps } = await import('#lib/internals/recipes/urgentRedemption.js');
		const steps = await getUrgentRedemptionSteps(baseRequest());

		expect(steps.map((s) => s.id)).toEqual(['urgentRedemption']);
		expect(mockReadContract).not.toHaveBeenCalled();
	});

	it('binds the redemption to the floor of its preview', async () => {
		const { getUrgentRedemptionSteps } = await import('#lib/internals/recipes/urgentRedemption.js');
		const steps = await getUrgentRedemptionSteps(baseRequest());

		expect(steps.map((s) => [s.id, s.drops?.includes('quotes') === true])).toEqual([
			['urgentRedemption', true]
		]);
	});

	describe('execution', () => {
		it('calls TroveManager.urgentRedemption with amount, trove ids, and floor', async () => {
			const { getUrgentRedemptionSteps } =
				await import('#lib/internals/recipes/urgentRedemption.js');
			const steps = await getUrgentRedemptionSteps(baseRequest());
			const hash = await steps.find((s) => s.id === 'urgentRedemption')!.send(writeContract);

			expect(hash).toBe(MOCK_TX_HASH);
			const call = mockWriteContract.mock.calls.at(-1)![0];
			expect(call.address).toBe(contractAddress('TroveManager', 1));
			expect(call.functionName).toBe('urgentRedemption');
			expect(call.args).toEqual([1000n * ONE, TROVE_IDS, (99n * ONE) / 100n]);
		});
	});

	describe('guards', () => {
		it.each([
			['empty trove selection', { troveIds: [] as bigint[] }, /no troves selected/i],
			['zero amount', { boldAmount: 0n }, /nothing to redeem/i],
			['zero collateral floor', { minCollateral: 0n }, /preview unavailable/i]
		])('rejects on %s before any contract call', async (_label, overrides, message) => {
			const { getUrgentRedemptionSteps } =
				await import('#lib/internals/recipes/urgentRedemption.js');

			await expect(getUrgentRedemptionSteps(baseRequest(overrides))).rejects.toThrow(message);
			expect(mockReadContract).not.toHaveBeenCalled();
			expect(mockWriteContract).not.toHaveBeenCalled();
		});
	});

	describe('fetchRedeemableTroves', () => {
		interface FakeTrove {
			id: bigint;
			debt: bigint;
			coll: bigint;
			rate: bigint;
		}
		const trove = (id: bigint, debt: bigint, coll = ONE, rate = 5n * 10n ** 16n): FakeTrove => ({
			id,
			debt,
			coll,
			rate
		});

		/**
		 * A branch: `listed` is SortedTroves from its tail, the lowest rate
		 * first, which MultiTroveGetter reads the way the contract does (a
		 * negative start index counts from the tail, a count past the end is
		 * cut short); `unlisted` are in TroveManager's id array but not in the
		 * list, as zombie troves are. The id array holds the unlisted first, so
		 * nothing can rely on it following the list.
		 */
		function fakeBranch(listed: FakeTrove[], unlisted: FakeTrove[] = []) {
			const all = [...unlisted, ...listed];
			const getterCalls: { start: bigint; count: bigint }[] = [];
			const contractCalls: string[] = [];

			const answer = ({ functionName, args }: { functionName: string; args?: unknown[] }) => {
				contractCalls.push(functionName);
				switch (functionName) {
					case 'getTroveIdsCount':
						return BigInt(all.length);
					case 'getMultipleSortedTroves': {
						const [, start, count] = args as [bigint, bigint, bigint];
						if (start >= 0n) throw new Error('read from the head, which nothing asks for');
						getterCalls.push({ start, count });
						const from = Number(-(start + 1n));
						return listed.slice(from, from + Number(count)).map((t) => ({
							id: t.id,
							entireDebt: t.debt,
							entireColl: t.coll,
							annualInterestRate: t.rate
						}));
					}
					case 'getTroveFromTroveIdsArray':
						return all[Number((args as [bigint])[0])]!.id;
					case 'getLatestTroveData': {
						const found = all.find((t) => t.id === (args as [bigint])[0])!;
						return {
							entireDebt: found.debt,
							entireColl: found.coll,
							annualInterestRate: found.rate
						};
					}
					default:
						throw new Error(`unexpected read ${functionName}`);
				}
			};

			mockReadContract.mockImplementation(async (_config, call) => answer(call));
			// wagmi hands back { status, result } for each call unless failure is not allowed
			mockReadContracts.mockImplementation(
				async (
					_config,
					{ contracts, allowFailure }: { contracts: never[]; allowFailure?: boolean }
				) =>
					contracts.map((call) => {
						const result = answer(call);
						return allowFailure === false ? result : { status: 'success', result };
					})
			);
			return { getterCalls, contractCalls };
		}

		const fetchTroves = async (
			...args: Parameters<
				typeof import('#lib/internals/redemption/redeemableTroves.js').fetchRedeemableTroves
			>
		) => {
			const { fetchRedeemableTroves } =
				await import('#lib/internals/redemption/redeemableTroves.js');
			return fetchRedeemableTroves(...args);
		};

		it('reads MultiTroveGetter from the tail and maps the troves', async () => {
			const chain = fakeBranch([
				trove(1n, 1000n * ONE, ONE, 5n * 10n ** 16n),
				trove(3n, 500n * ONE, 2n * ONE, 10n ** 16n)
			]);

			const troves = await fetchTroves(1);

			const call = mockReadContract.mock.calls.find(
				([, c]) => c.functionName === 'getMultipleSortedTroves'
			)![1];
			expect(call.address).toBe(contractAddress('MultiTroveGetter'));
			expect(call.args).toEqual([1n, -1n, 200n]);
			expect(chain.getterCalls).toHaveLength(1);
			expect(troves).toEqual([
				{ troveId: 1n, debt: 1000n * ONE, coll: ONE, interestRate: 5n * 10n ** 16n },
				{ troveId: 3n, debt: 500n * ONE, coll: 2n * ONE, interestRate: 10n ** 16n }
			]);
		});

		it('drops a listed trove that owes nothing', async () => {
			fakeBranch([trove(1n, 1000n * ONE), trove(2n, 0n), trove(3n, 500n * ONE)]);

			expect((await fetchTroves(1)).map((t) => t.troveId)).toEqual([1n, 3n]);
		});

		// SortedTroves holds more than a page: the reference frontend's 200 left
		// the rest of the branch out of the list
		it('reads a list longer than a page, a page after the last, tail first', async () => {
			const listed = [1n, 2n, 3n, 4n, 5n].map((id) => trove(id, id * 100n * ONE));
			const chain = fakeBranch(listed);

			const troves = await fetchTroves(2, 2);

			expect(chain.getterCalls).toEqual([
				{ start: -1n, count: 2n },
				{ start: -3n, count: 2n },
				{ start: -5n, count: 2n }
			]);
			expect(troves.map((t) => t.troveId)).toEqual([1n, 2n, 3n, 4n, 5n]);
		});

		it('asks for no page past the troves the branch has', async () => {
			const chain = fakeBranch([1n, 2n, 3n, 4n].map((id) => trove(id, 100n * ONE)));

			const troves = await fetchTroves(0, 2);

			expect(chain.getterCalls).toHaveLength(2);
			expect(troves).toHaveLength(4);
		});

		// Zombie troves count in the branch's total, but the list ends before them
		it('stops at the first page that comes up short', async () => {
			const chain = fakeBranch(
				[1n, 2n, 3n].map((id) => trove(id, 100n * ONE)),
				[4n, 5n, 6n, 7n, 8n, 9n, 10n].map((id) => trove(id, 100n * ONE))
			);

			await fetchTroves(1, 2);

			expect(chain.getterCalls).toHaveLength(2);
		});

		it('reads nothing of the list for a branch with no troves', async () => {
			const chain = fakeBranch([]);

			expect(await fetchTroves(0)).toEqual([]);
			expect(chain.getterCalls).toEqual([]);
		});

		// A redemption that leaves a trove under the minimum debt leaves it a
		// zombie, out of SortedTroves, and urgentRedemption still takes from it
		it('adds a trove that TroveManager has but SortedTroves lacks', async () => {
			fakeBranch(
				[trove(1n, 1000n * ONE), trove(2n, 700n * ONE)],
				[trove(9n, 300n * ONE, 3n * ONE, 7n * 10n ** 16n)]
			);

			const troves = await fetchTroves(1);

			expect(troves.map((t) => t.troveId)).toEqual([1n, 2n, 9n]);
			expect(troves.at(-1)).toEqual({
				troveId: 9n,
				debt: 300n * ONE,
				coll: 3n * ONE,
				interestRate: 7n * 10n ** 16n
			});
		});

		// Live on mainnet, every zombie trove has no debt left, and
		// urgentRedemption skips those
		it('leaves out an unlisted trove that owes nothing', async () => {
			fakeBranch([trove(1n, 1000n * ONE)], [trove(8n, 0n, 5n * ONE), trove(9n, 300n * ONE)]);

			expect((await fetchTroves(1)).map((t) => t.troveId)).toEqual([1n, 9n]);
		});

		it('reads the ids of the branch only when the list lacks some', async () => {
			const chain = fakeBranch([trove(1n, 1000n * ONE), trove(2n, 700n * ONE)]);

			await fetchTroves(1);

			expect(chain.contractCalls).not.toContain('getTroveFromTroveIdsArray');
			expect(chain.contractCalls).not.toContain('getLatestTroveData');
		});

		it('rejects when a read fails, rather than offering a part of the list', async () => {
			fakeBranch([trove(1n, 1000n * ONE)], [trove(9n, 300n * ONE)]);
			mockReadContracts.mockRejectedValue(new Error('RPC down'));

			await expect(fetchTroves(1)).rejects.toThrow('RPC down');
		});
	});
});

import { describe, it, expect, beforeEach, vi, type Mock } from 'vitest';
import { succeeded } from 'web3state-svelte/testing/stand-ins';
import type { Address, Initiative } from '#lib/types/index.js';
import type {
	AllocationHistory,
	TotalAllocationRow,
	UserAllocationRow
} from '#lib/internals/governance/readers.js';

/**
 * Finding the bribes an account can claim (backlog N46). The scan used to be
 * 135 lines in ClaimBribesPanel, with no test of its arithmetic; its figures
 * are what a claim transaction is built from.
 */

const ACCOUNT = '0x1111111111111111111111111111111111111111' as Address;
const INITIATIVE_A = '0x2222222222222222222222222222222222222222' as Address;
const INITIATIVE_B = '0x3333333333333333333333333333333333333333' as Address;
const TOKEN = '0x4444444444444444444444444444444444444444' as Address;

const EPOCH_DURATION = 604_800n;
const EPOCH_START = 1_700_000_000n;

const readContracts = vi.fn();
vi.mock('@wagmi/core', async (importOriginal) => ({
	...(await importOriginal<typeof import('@wagmi/core')>())
}));
vi.mock('viem/actions', async (importOriginal) => ({
	...(await importOriginal<typeof import('viem/actions')>()),
	getBlockNumber: async () => 1n,
	getBlock: async () => ({
		number: 1n,
		hash: '0x0000000000000000000000000000000000000000000000000000000000000001'
	}),
	multicall: async (...args: unknown[]) => succeeded(await readContracts(...args))
}));

const {
	bribeScanWindow,
	bribeClaim,
	readEpochBribes,
	scanClaimableBribes,
	BRIBING_CHECK_EPOCH_LIMIT
} = await import('#lib/internals/governance/bribes.js');

describe('bribeScanWindow', () => {
	it('is nothing until an epoch has completed', () => {
		expect(bribeScanWindow(0n)).toBe(null);
		expect(bribeScanWindow(1n)).toBe(null);
	});

	it('is every completed epoch, the current one being still open', () => {
		expect(bribeScanWindow(2n)).toEqual({ start: 1, end: 1 });
		expect(bribeScanWindow(10n)).toEqual({ start: 1, end: 9 });
	});

	it('reaches back 52 epochs, the reference frontend’s window, and no further', () => {
		expect(BRIBING_CHECK_EPOCH_LIMIT).toBe(52);
		expect(bribeScanWindow(53n)).toEqual({ start: 1, end: 52 });
		expect(bribeScanWindow(54n)).toEqual({ start: 2, end: 53 });
		expect(bribeScanWindow(100n)).toEqual({ start: 48, end: 99 });
	});
});

describe('bribeClaim', () => {
	// At epoch 10, epoch 9 ended exactly when epoch 10 began
	const epochEnd = (epoch: number, currentEpoch = 10n) =>
		EPOCH_START - (currentEpoch - BigInt(epoch)) * EPOCH_DURATION + EPOCH_DURATION;

	const bribe = (overrides: Partial<Parameters<typeof bribeClaim>[0]['bribe']> = {}) => ({
		epoch: 9,
		claimed: false,
		remainingBold: 1000n,
		remainingToken: 2000n,
		claimedVotes: 0n,
		...overrides
	});
	// Votes with no offset: voting power is the stake times the time
	const votes = (lqty: bigint, epoch = 1) => ({ epoch, voteLQTY: lqty, voteOffset: 0n });

	function claim(overrides: Partial<Parameters<typeof bribeClaim>[0]> = {}) {
		return bribeClaim({
			epoch: 9,
			currentEpoch: 10n,
			epochStart: EPOCH_START,
			bribe: bribe(),
			userHistory: [votes(100n)],
			totalHistory: [votes(400n)],
			...overrides
		});
	}

	it('shares the bribe pro rata by voting power', () => {
		expect(claim()).toEqual({
			boldAmount: 250n,
			tokenAmount: 500n,
			prevLQTYAllocationEpoch: 1n,
			prevTotalLQTYAllocationEpoch: 1n
		});
	});

	it('rounds the share down', () => {
		expect(claim({ totalHistory: [votes(300n)] })).toMatchObject({
			boldAmount: 333n,
			tokenAmount: 666n
		});
	});

	it('is nothing for a bribe already claimed', () => {
		expect(claim({ bribe: bribe({ claimed: true }) })).toBe(null);
	});

	it('is nothing when nothing of the bribe is left', () => {
		expect(claim({ bribe: bribe({ remainingBold: 0n, remainingToken: 0n }) })).toBe(null);
	});

	it('is still something when only one of the two is left', () => {
		expect(claim({ bribe: bribe({ remainingBold: 0n }) })).toMatchObject({
			boldAmount: 0n,
			tokenAmount: 500n
		});
		expect(claim({ bribe: bribe({ remainingToken: 0n }) })).toMatchObject({
			boldAmount: 250n,
			tokenAmount: 0n
		});
	});

	describe('the allocations in force', () => {
		it('are the newest at or before the epoch', () => {
			const result = claim({
				epoch: 6,
				bribe: bribe({ epoch: 6 }),
				userHistory: [votes(100n, 8), votes(100n, 6), votes(900n, 2)],
				totalHistory: [votes(400n, 7), votes(400n, 5), votes(400n, 1)]
			});

			expect(result).toMatchObject({
				prevLQTYAllocationEpoch: 6n,
				prevTotalLQTYAllocationEpoch: 5n
			});
		});

		it('are none when every one is later than the epoch', () => {
			expect(claim({ userHistory: [votes(100n, 10)] })).toBe(null);
			expect(claim({ totalHistory: [votes(400n, 10)] })).toBe(null);
		});

		it('are none for an account that never voted, or an initiative nobody voted on', () => {
			expect(claim({ userHistory: [] })).toBe(null);
			expect(claim({ totalHistory: [] })).toBe(null);
		});

		// The vote in force was withdrawn: an earlier one is not still owed
		it('are not looked past when the one in force has no votes for the initiative', () => {
			expect(claim({ userHistory: [votes(0n, 5), votes(100n, 2)] })).toBe(null);
		});
	});

	describe('voting power', () => {
		// Voting power is stake * t - offset, at the end of the epoch: the offset
		// stands for the time the stake has not been in
		const withOffset = (lqty: bigint, vp: bigint, at: bigint) => ({
			epoch: 1,
			voteLQTY: lqty,
			voteOffset: lqty * at - vp
		});

		it('is measured at the end of the epoch', () => {
			const at = epochEnd(9);
			// 1,000 of 5,000 at the epoch's end; a clock a second off would move both
			const result = claim({
				userHistory: [withOffset(10n, 1000n, at)],
				totalHistory: [withOffset(10n, 5000n, at)]
			});

			expect(result).toMatchObject({ boldAmount: 200n, tokenAmount: 400n });
		});

		it('takes the end of an earlier epoch for an earlier epoch', () => {
			const at = epochEnd(5);
			const result = claim({
				epoch: 5,
				bribe: bribe({ epoch: 5 }),
				userHistory: [withOffset(10n, 1000n, at)],
				totalHistory: [withOffset(10n, 5000n, at)]
			});

			expect(result).toMatchObject({ boldAmount: 200n, tokenAmount: 400n });
		});
	});

	describe('what others have claimed', () => {
		it('leaves the share of what remains', () => {
			// 400 votes in all, 100 of them paid out: 300 remain, and the user has 100
			const result = claim({ bribe: bribe({ claimedVotes: 100n * epochEnd(9) }) });

			expect(result).toMatchObject({ boldAmount: 333n, tokenAmount: 666n });
		});

		it('caps the share at what remains', () => {
			// 400 in all, 300 paid out: 100 remain, though the user holds 300 of the 400
			const result = claim({
				userHistory: [votes(300n)],
				bribe: bribe({ claimedVotes: 300n * epochEnd(9) })
			});

			expect(result).toMatchObject({ boldAmount: 1000n, tokenAmount: 2000n });
		});

		it('is nothing when all of it was paid out', () => {
			expect(claim({ bribe: bribe({ claimedVotes: 400n * epochEnd(9) }) })).toBe(null);
			expect(claim({ bribe: bribe({ claimedVotes: 500n * epochEnd(9) }) })).toBe(null);
		});
	});

	it('is nothing for a vote with no power at the epoch’s end', () => {
		const at = epochEnd(9);
		expect(claim({ userHistory: [{ epoch: 1, voteLQTY: 100n, voteOffset: 100n * at }] })).toBe(
			null
		);
	});

	// An offset that outgrew the stake gives a negative power, never a negative claim
	it('is nothing for a vote whose offset is more than the stake is worth', () => {
		const at = epochEnd(9);
		expect(
			claim({ userHistory: [{ epoch: 1, voteLQTY: 100n, voteOffset: 100n * at + 10n ** 20n }] })
		).toBe(null);
	});

	it('is nothing for a share that rounds to nothing', () => {
		expect(
			claim({
				bribe: bribe({ remainingBold: 1n, remainingToken: 0n }),
				userHistory: [votes(1n)],
				totalHistory: [votes(1_000n)]
			})
		).toBe(null);
	});
});

describe('readEpochBribes', () => {
	beforeEach(() => {
		readContracts.mockReset();
	});

	it('asks, for each epoch of the window, whether it was claimed and what is left', async () => {
		readContracts.mockResolvedValue([false, [10n, 20n, 30n], true, [0n, 0n, 0n]]);

		const bribes = await readEpochBribes(INITIATIVE_A, ACCOUNT, { start: 4, end: 5 });

		const { contracts } = readContracts.mock.calls[0]![1];
		expect(
			contracts.map((c: { functionName: string; address: Address; args: unknown[] }) => [
				c.functionName,
				c.address,
				c.args
			])
		).toEqual([
			['claimedBribeAtEpoch', INITIATIVE_A, [ACCOUNT, 4n]],
			['bribeByEpoch', INITIATIVE_A, [4n]],
			['claimedBribeAtEpoch', INITIATIVE_A, [ACCOUNT, 5n]],
			['bribeByEpoch', INITIATIVE_A, [5n]]
		]);
		expect(bribes).toEqual([
			{ epoch: 4, claimed: false, remainingBold: 10n, remainingToken: 20n, claimedVotes: 30n },
			{ epoch: 5, claimed: true, remainingBold: 0n, remainingToken: 0n, claimedVotes: 0n }
		]);
	});

	it('fails when a read does', async () => {
		readContracts.mockRejectedValue(new Error('rpc down'));

		await expect(readEpochBribes(INITIATIVE_A, ACCOUNT, { start: 1, end: 2 })).rejects.toThrow(
			'rpc down'
		);
	});
});

describe('scanClaimableBribes', () => {
	const initiative = (address: Address, name: string, bribeToken?: Address): Initiative => ({
		address,
		name,
		isBribeInitiative: true,
		bribeToken
	});

	/** Rows of `[epoch, votes]`, which cover every epoch unless `upTo` says the last one they do */
	const totals = (
		rows: Array<[number, bigint]>,
		upTo: number | null = null
	): AllocationHistory<TotalAllocationRow> => ({
		upTo,
		rows: rows.map(([epoch, voteLQTY]) => ({
			epoch,
			voteLQTY,
			vetoLQTY: 0n,
			voteOffset: 0n,
			vetoOffset: 0n
		}))
	});
	/** The account's own, by initiative */
	const votes = (
		by: Partial<Record<Address, Array<[number, bigint]>>>,
		upTo: number | null = null
	): AllocationHistory<UserAllocationRow> => ({
		upTo,
		rows: Object.entries(by).flatMap(([address, rows]) =>
			totals(rows!).rows.map((row) => ({ ...row, initiative: address as Address }))
		)
	});

	/** Two that take bribes, and the account voted for each */
	const both = [initiative(INITIATIVE_A, 'Alpha'), initiative(INITIATIVE_B, 'Beta')];
	const votesOnBoth = () => votes({ [INITIATIVE_A]: [[1, 100n]], [INITIATIVE_B]: [[1, 100n]] });

	// What readContracts answers for each epoch asked, by epoch
	let bribeAt: (initiative: Address, epoch: bigint) => [bigint, bigint, bigint];
	let claimedAt: (epoch: bigint) => boolean;
	// What a token answers of itself, by the call; nothing for one it lacks
	let tokenSays: (token: Address) => { symbol?: string; decimals?: number };
	// What the initiative's own list holds for an epoch: the votes and their offset
	let totalAt: (initiative: Address, epoch: bigint) => [bigint, bigint];

	let readUserHistory: Mock<(account: Address) => Promise<AllocationHistory<UserAllocationRow>>>;
	let readTotalHistory: Mock<
		(initiative: Address) => Promise<AllocationHistory<TotalAllocationRow>>
	>;
	let controller: AbortController;

	beforeEach(() => {
		bribeAt = () => [1000n, 2000n, 0n];
		claimedAt = () => false;
		totalAt = () => [400n, 0n];
		tokenSays = () => ({ symbol: 'TKN', decimals: 18 });
		readContracts
			.mockReset()
			.mockImplementation(
				async (
					_config,
					{
						contracts
					}: { contracts: Array<{ functionName: string; address: Address; args: bigint[] }> }
				) =>
					contracts.map((c) =>
						c.functionName === 'claimedBribeAtEpoch'
							? claimedAt(c.args[1]!)
							: c.functionName === 'totalLQTYAllocatedByEpoch'
								? totalAt(c.address, c.args[0]!)
								: c.functionName === 'symbol' || c.functionName === 'decimals'
									? tokenSays(c.address)[c.functionName]
									: bribeAt(c.address, c.args[0]!)
					)
			);
		readUserHistory = vi.fn(async () => votes({ [INITIATIVE_A]: [[1, 100n]] }));
		readTotalHistory = vi.fn(async () => totals([[1, 400n]]));
		controller = new AbortController();
	});

	const scan = (overrides: Partial<Parameters<typeof scanClaimableBribes>[0]> = {}) =>
		scanClaimableBribes({
			account: ACCOUNT,
			initiatives: [initiative(INITIATIVE_A, 'Alpha', TOKEN)],
			epoch: 4n,
			epochStart: EPOCH_START,
			readUserHistory,
			readTotalHistory,
			signal: controller.signal,
			...overrides
		});

	/** The epochs the scan called `functionName` for, in turn */
	const asked = (functionName: string) =>
		readContracts.mock.calls
			.flatMap(([, { contracts }]) => contracts as Array<{ functionName: string; args: bigint[] }>)
			.filter((c) => c.functionName === functionName)
			.map((c) => c.args.at(-1));

	it('lists what can be claimed from each completed epoch', async () => {
		const found = await scan();

		expect(found!.claimable).toEqual(
			[1n, 2n, 3n].map((epoch) => ({
				initiative: INITIATIVE_A,
				initiativeName: 'Alpha',
				epoch,
				boldAmount: 250n,
				tokenAmount: 500n,
				tokenAddress: TOKEN,
				tokenSymbol: 'TKN',
				tokenDecimals: 18,
				prevLQTYAllocationEpoch: 1n,
				prevTotalLQTYAllocationEpoch: 1n
			}))
		);
	});

	it('reads the window’s epochs, and no others', async () => {
		await scan({ epoch: 4n });

		expect(asked('claimedBribeAtEpoch')).toEqual([1n, 2n, 3n]);
		expect(asked('bribeByEpoch')).toEqual([1n, 2n, 3n]);
	});

	it('skips an epoch already claimed', async () => {
		claimedAt = (epoch) => epoch === 2n;

		const found = await scan();

		expect(found!.claimable.map((b) => b.epoch)).toEqual([1n, 3n]);
	});

	describe('the total a claim names', () => {
		// The contract holds a total at epochs 1 and 5. At epoch 3 somebody
		// vetoed and nobody voted: the history has a row, with the votes as
		// they were, and the contract, which is told of no veto, holds nothing
		beforeEach(() => {
			readTotalHistory.mockResolvedValue(
				totals([
					[1, 400n],
					[3, 400n],
					[5, 800n]
				])
			);
			totalAt = (_initiative, epoch) => (epoch === 3n ? [0n, 0n] : [400n, 0n]);
		});

		it('is the one before a row the contract holds no item for', async () => {
			const found = await scan({ epoch: 6n });

			expect(found!.claimable.map((b) => [b.epoch, b.prevTotalLQTYAllocationEpoch])).toEqual([
				[1n, 1n],
				[2n, 1n],
				[3n, 1n],
				[4n, 1n],
				[5n, 5n]
			]);
		});

		it('leaves the amounts as the row left out sized them', async () => {
			const found = await scan({ epoch: 6n });

			expect(found!.claimable.map((b) => b.boldAmount)).toEqual([250n, 250n, 250n, 250n, 125n]);
		});

		it('asks the contract once for each total named', async () => {
			await scan({ epoch: 6n });

			expect(asked('totalLQTYAllocatedByEpoch')).toEqual([1n, 3n, 5n]);
		});

		it('is none, and there is no claim, where the contract holds no total at all', async () => {
			totalAt = () => [0n, 0n];

			expect(await scan({ epoch: 6n })).toEqual({ claimable: [], unread: [] });
		});
	});

	it('finds nothing, and reads nothing, before an epoch has completed', async () => {
		expect(await scan({ epoch: 1n })).toEqual({ claimable: [], unread: [] });

		expect(readUserHistory).not.toHaveBeenCalled();
		expect(readContracts).not.toHaveBeenCalled();
	});

	it('finds nothing, and reads nothing, without a bribe initiative', async () => {
		expect(await scan({ initiatives: [] })).toEqual({ claimable: [], unread: [] });

		expect(readUserHistory).not.toHaveBeenCalled();
		expect(readContracts).not.toHaveBeenCalled();
	});

	it('goes through the initiatives in turn, each with its own history', async () => {
		readUserHistory.mockResolvedValue(
			votes({ [INITIATIVE_A]: [[1, 100n]], [INITIATIVE_B]: [[1, 300n]] })
		);
		readTotalHistory.mockImplementation(async (initiative: Address) =>
			totals([[1, initiative === INITIATIVE_A ? 400n : 600n]])
		);

		const found = await scan({
			initiatives: [initiative(INITIATIVE_A, 'Alpha'), initiative(INITIATIVE_B, 'Beta')],
			epoch: 2n
		});

		expect(readUserHistory).toHaveBeenCalledTimes(1);
		expect(readTotalHistory.mock.calls.map((c) => c[0])).toEqual([INITIATIVE_A, INITIATIVE_B]);
		expect(found!.claimable.map((b) => [b.initiativeName, b.boldAmount])).toEqual([
			['Alpha', 250n],
			['Beta', 500n]
		]);
	});

	// Initiatives are matched however their addresses are cased, on either side
	it.each([
		['the history is checksummed and the initiative is not', 'lower', 'mixed'],
		['the initiative is checksummed and the history is not', 'mixed', 'lower']
	])(
		'matches the account’s allocations to an initiative when %s',
		async (_name, initiativeCase, historyCase) => {
			const addresses = {
				lower: '0xabcdef0000000000000000000000000000000002' as Address,
				mixed: '0xAbCdEf0000000000000000000000000000000002' as Address
			};
			readUserHistory.mockResolvedValue(
				votes({ [addresses[historyCase as 'lower' | 'mixed']]: [[1, 100n]] })
			);

			const found = await scan({
				initiatives: [initiative(addresses[initiativeCase as 'lower' | 'mixed'], 'Alpha')]
			});

			expect(found!.claimable).toHaveLength(3);
		}
	);

	// It owes the account nothing, and its epochs are a hundred calls
	it.each([
		['voted on another alone', { [INITIATIVE_B]: [[1, 100n]] as Array<[number, bigint]> }],
		['only ever vetoed it', { [INITIATIVE_A]: [[1, 0n]] as Array<[number, bigint]> }]
	])('reads nothing of an initiative where the account %s', async (_name, by) => {
		readUserHistory.mockResolvedValue(votes(by));

		expect(await scan()).toEqual({ claimable: [], unread: [] });
		expect(readTotalHistory).not.toHaveBeenCalled();
		expect(readContracts).not.toHaveBeenCalled();
	});

	it('still lists what is owed for the epochs before the account withdrew its vote', async () => {
		readUserHistory.mockResolvedValue(
			votes({
				[INITIATIVE_A]: [
					[1, 100n],
					[3, 0n]
				]
			})
		);

		const found = await scan({ epoch: 5n });

		expect(found!.claimable.map((b) => b.epoch)).toEqual([1n, 2n]);
	});

	// The governance API's files get an epoch an hour or more after it ends.
	// A claim for that epoch named the row before it, and the contract refused it
	it.each([
		['the account’s', 3, null],
		['the initiative’s', null, 3],
		['one of the two', 5, 3]
	])('stops at the last epoch %s history covers', async (_name, user, total) => {
		readUserHistory.mockResolvedValue(votes({ [INITIATIVE_A]: [[1, 100n]] }, user));
		readTotalHistory.mockResolvedValue(totals([[1, 400n]], total));

		const found = await scan({ epoch: 6n });

		expect(found!.claimable.map((b) => b.epoch)).toEqual([1n, 2n, 3n]);
	});

	it('never scans the open epoch, whatever the histories say they cover', async () => {
		readUserHistory.mockResolvedValue(votes({ [INITIATIVE_A]: [[1, 100n]] }, 9));
		readTotalHistory.mockResolvedValue(totals([[1, 400n]], 9));

		const found = await scan({ epoch: 3n });

		expect(found!.claimable.map((b) => b.epoch)).toEqual([1n, 2n]);
	});

	// The histories need not arrive in order: the allocation in force is the newest
	it('takes the newest allocation in force whatever order the histories come in', async () => {
		readUserHistory.mockResolvedValue(
			votes({
				[INITIATIVE_A]: [
					[2, 200n],
					[1, 100n],
					[3, 300n]
				]
			})
		);
		readTotalHistory.mockResolvedValue(
			totals([
				[1, 400n],
				[3, 400n],
				[2, 400n]
			])
		);

		const found = await scan({ epoch: 4n });

		// Epoch 3 is in force for epoch 3 (300 votes), epoch 2 for epoch 2, epoch 1 for 1
		expect(
			found!.claimable.map((b) => [
				b.epoch,
				b.prevLQTYAllocationEpoch,
				b.prevTotalLQTYAllocationEpoch,
				b.boldAmount
			])
		).toEqual([
			[1n, 1n, 1n, 250n],
			[2n, 2n, 2n, 500n],
			[3n, 3n, 3n, 750n]
		]);
	});

	// Its name was the vote page's to read, so a visit straight to the claims
	// showed "Unknown token", and its decimals nobody's: 5 USDC was "<0.0001"
	it('reads what each initiative bribes in from the token', async () => {
		const other: Address = '0xCCccCCccCCccCCccCCccCCccCCccCCccCCccCCcC';
		readUserHistory.mockResolvedValue(votesOnBoth());
		tokenSays = (token) => (token === other ? {} : { symbol: 'USDC', decimals: 6 });

		const found = await scan({
			epoch: 2n,
			initiatives: [
				initiative(INITIATIVE_A, 'Alpha', TOKEN),
				initiative(INITIATIVE_B, 'Beta', other)
			]
		});

		expect(found!.claimable).toMatchObject([
			{ tokenAddress: TOKEN, tokenSymbol: 'USDC', tokenDecimals: 6 },
			{ tokenAddress: other, tokenSymbol: undefined, tokenDecimals: null }
		]);
	});

	describe('when it is aborted', () => {
		beforeEach(() => {
			readUserHistory.mockResolvedValue(votesOnBoth());
		});

		it('stops after the account’s history, before the multicall', async () => {
			readUserHistory.mockImplementation(async () => {
				controller.abort();
				return votes({ [INITIATIVE_A]: [[1, 100n]] });
			});

			expect(await scan()).toBe(null);
			expect(readTotalHistory).not.toHaveBeenCalled();
			expect(readContracts).not.toHaveBeenCalled();
		});

		it('stops after the initiatives’ total histories, before their bribes', async () => {
			readTotalHistory.mockImplementation(async () => {
				controller.abort();
				return totals([[1, 400n]]);
			});

			expect(await scan()).toBe(null);
			expect(asked('bribeByEpoch')).toEqual([]);
		});

		it('stops after the multicall, before the next initiative', async () => {
			readContracts.mockImplementation(async () => {
				controller.abort();
				return [false, [1000n, 2000n, 0n], false, [1000n, 2000n, 0n], false, [1000n, 2000n, 0n]];
			});

			expect(await scan({ initiatives: both })).toBe(null);
			expect(readContracts).toHaveBeenCalledTimes(1);
		});

		it('stops after the totals are confirmed, before the next initiative', async () => {
			totalAt = () => {
				controller.abort();
				return [400n, 0n];
			};

			expect(await scan({ initiatives: both })).toBe(null);
			// The first one's epochs, and its totals
			expect(readContracts).toHaveBeenCalledTimes(2);
		});
	});

	describe('when a read fails', () => {
		it('fails with it, for the account’s history', async () => {
			readUserHistory.mockRejectedValue(new Error('history down'));

			await expect(scan()).rejects.toThrow('history down');
		});

		it('fails with it, for an initiative’s total history', async () => {
			readTotalHistory.mockRejectedValue(new Error('total down'));

			await expect(scan()).rejects.toThrow('total down');
		});

		it('fails with it, for the multicall', async () => {
			readContracts.mockRejectedValue(new Error('rpc down'));

			await expect(scan()).rejects.toThrow('rpc down');
		});

		it('fails with it, for the totals the contract holds', async () => {
			totalAt = () => {
				throw new Error('totals down');
			};

			await expect(scan()).rejects.toThrow('totals down');
		});
	});

	// Whatever answers bribeToken() is listed as taking bribes: one contract
	// that reverts once took every other initiative's bribes off the page
	describe('when an initiative cannot be read', () => {
		beforeEach(() => {
			readUserHistory.mockResolvedValue(votesOnBoth());
		});

		it('lists what the others owe, and names it', async () => {
			bribeAt = (address) => {
				if (address === INITIATIVE_B) throw new Error('execution reverted');
				return [1000n, 2000n, 0n];
			};

			const found = await scan({ initiatives: both });

			expect(found!.claimable.map((b) => [b.initiativeName, b.epoch])).toEqual([
				['Alpha', 1n],
				['Alpha', 2n],
				['Alpha', 3n]
			]);
			expect(found!.unread).toEqual([both[1]]);
		});

		it('names it when its own list of totals cannot be read, and lists nothing of it', async () => {
			totalAt = (address) => {
				if (address === INITIATIVE_A) throw new Error('execution reverted');
				return [400n, 0n];
			};

			const found = await scan({ initiatives: both });

			expect(found!.claimable.map((b) => b.initiativeName)).toEqual(['Beta', 'Beta', 'Beta']);
			expect(found!.unread).toEqual([both[0]]);
		});

		it('fails, with the first failure, when none could be read', async () => {
			bribeAt = (address) => {
				throw new Error(address === INITIATIVE_A ? 'alpha down' : 'beta down');
			};

			await expect(scan({ initiatives: both })).rejects.toThrow('alpha down');
		});
	});
});

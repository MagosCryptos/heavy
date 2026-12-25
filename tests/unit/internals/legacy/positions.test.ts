import { describe, it, expect, beforeEach, vi } from 'vitest';
import { LEGACY } from '../../../../src/config/legacy.ts';

/**
 * An account's V2-Legacy positions, read from the chain. Heavy's /legacy
 * read nothing; upstream lists troves from a snapshot and drops the ones
 * without debt, so a zombie still holding 0.7 ETH didn't show.
 */

const ACCOUNT = '0x57622d4c4be22ab9ad3Da104dc281d738e6F5b6a' as const;
const OTHER = '0x931433324E6B0b5B04E3460ef3fb3f78dda3c721' as const;
const WAD = 10n ** 18n;
const ZERO = '0x0000000000000000000000000000000000000000';
const D929 = '0xD929C1927988625f834B9A39b562018CF6DAEDa5';
const UNKNOWN = '0x9999999999999999999999999999999999999999';

interface FakeTrove {
	id: bigint;
	owner: string;
	debt: bigint;
	coll: bigint;
	status?: number;
	manager?: string;
	receiver?: string;
}

let chain: {
	troves: FakeTrove[][];
	shutdownTime: bigint[];
	sp: { deposit: bigint; collGain: bigint; yieldGain: bigint; stashed?: bigint }[];
	bold: bigint;
	userStates: bigint[];
	allocations: Record<string, bigint[]>;
	fail?: string;
};

// The branches' BorrowerOperations and TroveNFT are pinned in config, not read
const bo = (b: number) => LEGACY.BRANCHES[b]!.BORROWER_OPERATIONS;
const nft = (b: number) => LEGACY.BRANCHES[b]!.TROVE_NFT;
const branchOf = (address: string, key: 'TROVE_MANAGER' | 'STABILITY_POOL') =>
	LEGACY.BRANCHES.findIndex((b) => b[key].toLowerCase() === address.toLowerCase());

function answer(c: { address: string; functionName: string; args?: readonly unknown[] }) {
	const tm = branchOf(c.address, 'TROVE_MANAGER');
	const sp = branchOf(c.address, 'STABILITY_POOL');
	const nftBranch = [0, 1, 2].find((b) => nft(b) === c.address);
	const boBranch = [0, 1, 2].find((b) => bo(b) === c.address);
	const find = (branch: number, id: unknown) => chain.troves[branch]!.find((t) => t.id === id)!;
	switch (c.functionName) {
		case 'getTroveIdsCount':
			return BigInt(chain.troves[tm]!.length);
		case 'shutdownTime':
			return chain.shutdownTime[tm];
		case 'getTroveFromTroveIdsArray':
			return chain.troves[tm]![Number(c.args![0])]!.id;
		case 'ownerOf':
			return find(nftBranch!, c.args![0]).owner;
		case 'getLatestTroveData': {
			const t = find(tm, c.args![0]);
			return { entireDebt: t.debt, entireColl: t.coll };
		}
		case 'getTroveStatus':
			return find(tm, c.args![0]).status ?? 1;
		case 'removeManagerReceiverOf': {
			const t = find(boBranch!, c.args![0]);
			return [t.manager ?? ZERO, t.receiver ?? t.manager ?? ZERO];
		}
		case 'getCompoundedBoldDeposit':
			return chain.sp[sp]!.deposit;
		case 'getDepositorCollGain':
			return chain.sp[sp]!.collGain;
		case 'getDepositorYieldGainWithPending':
			return chain.sp[sp]!.yieldGain;
		case 'stashedColl':
			return chain.sp[sp]!.stashed ?? 0n;
		case 'balanceOf':
			return chain.bold;
		case 'userStates':
			return chain.userStates;
		case 'lqtyAllocatedByUserToInitiative':
			return chain.allocations[(c.args![1] as string).toLowerCase()] ?? [0n, 0n, 0n, 0n, 0n];
	}
	throw new Error(`unexpected ${c.functionName}`);
}

const readContracts = vi.fn(
	async (_config: unknown, { contracts }: { contracts: Parameters<typeof answer>[0][] }) =>
		contracts.map((c) =>
			chain.fail === c.functionName
				? { status: 'failure', error: new Error('429') }
				: { status: 'success', result: answer(c) }
		)
);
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
	multicall: (...args: Parameters<typeof readContracts>) => readContracts(...args)
}));

const { readLegacyPositions, readLegacyClose, hasLegacyPositions } =
	await import('#lib/internals/legacy/positions.js');
const { legacyCloseRoute } = await import('#lib/internals/protocol/rules.js');

const noSp = { deposit: 0n, collGain: 0n, yieldGain: 0n };

beforeEach(() => {
	readContracts.mockClear();
	// Mainnet's legacy troves, roughly: two ETH zombies opened through 0xD929
	// (one with no debt left), the lone wstETH loan with no manager, and the
	// lone rETH zombie opened through the legacy rETH zapper, on a branch that
	// shut down on 2026-12-06
	chain = {
		troves: [
			[
				{ id: 0xec52n, owner: OTHER, debt: 6n * WAD, coll: WAD / 4n, status: 4, manager: D929 },
				{ id: 0x65e4n, owner: ACCOUNT, debt: 0n, coll: (7n * WAD) / 10n, status: 4, manager: D929 }
			],
			[{ id: 0xbc7fn, owner: OTHER, debt: 199_723n * WAD, coll: 303n * WAD }],
			[
				{
					id: 0x2d4an,
					owner: ACCOUNT,
					debt: 1746n * WAD,
					coll: WAD,
					status: 4,
					manager: LEGACY.BRANCHES[2].LEVERAGE_ZAPPER
				}
			]
		],
		shutdownTime: [0n, 0n, 1_796_539_415n],
		// wstETH: a deposit; rETH: used up by liquidations, with gains left
		sp: [
			noSp,
			{ deposit: 3648n * WAD, collGain: WAD / 100n, yieldGain: 5n * WAD },
			{ deposit: 0n, collGain: WAD / 50n, yieldGain: 9n * WAD }
		],
		bold: 12n * WAD,
		userStates: [100n * WAD, 0n, 50n * WAD, 0n],
		allocations: { [LEGACY.INITIATIVES[1]]: [30n * WAD, 0n, 20n * WAD, 0n, 3n] }
	};
});

describe('readLegacyPositions', () => {
	it("lists the account's troves on every branch, a zombie with collateral and no debt included", async () => {
		const positions = await readLegacyPositions(ACCOUNT);

		expect(positions.troves.map((t) => [t.branchId, t.troveId, t.debt, t.coll, t.status])).toEqual([
			[0, 0x65e4n, 0n, (7n * WAD) / 10n, 4],
			[2, 0x2d4an, 1746n * WAD, WAD, 4]
		]);
		expect(positions.troves[0]!.close).toEqual({ kind: 'zapper', zapper: D929.toLowerCase() });
		// The branch's only trove can't close, and is charged no more interest
		expect(positions.troves[1]!.close).toEqual({ kind: 'lastTrove' });
		expect(positions.troves.map((t) => t.shutDown)).toEqual([false, true]);
		expect(positions.troves.map((t) => t.leftOnBranch)).toEqual([2n, 1n]);
		expect(positions.branches.map((b) => b.troveCount)).toEqual([2n, 1n, 1n]);
	});

	it('leaves out a trove with neither debt nor collateral', async () => {
		chain.troves[0]![1]!.coll = 0n;

		const positions = await readLegacyPositions(ACCOUNT);

		expect(positions.troves.map((t) => t.troveId)).toEqual([0x2d4an]);
	});

	it('reads the deposits, the stake and its votes, and legacy BOLD', async () => {
		const positions = await readLegacyPositions(ACCOUNT);

		expect(positions.spDeposits).toEqual([
			{ branchId: 1, deposit: 3648n * WAD, collGain: WAD / 100n, yieldGain: 5n * WAD },
			{ branchId: 2, deposit: 0n, collGain: WAD / 50n, yieldGain: 9n * WAD }
		]);
		expect(positions.stake).toEqual({
			staked: 150n * WAD,
			allocated: 50n * WAD,
			votedInitiatives: [LEGACY.INITIATIVES[1]],
			allocationsKnown: true
		});
		expect(positions.boldBalance).toBe(12n * WAD);
		expect(hasLegacyPositions(positions)).toBe(true);
	});

	// A withdrawal or a top-up that did not claim leaves the collateral gained
	// stashed in the pool, where it stays once the deposit is gone: nothing read
	// it, so /legacy said "No deposits" to an account that still had some to claim
	it('counts what is left stashed in a pool among its gains, with no deposit left too', async () => {
		chain.sp = [
			{ ...noSp, stashed: WAD / 8n },
			{ deposit: 3648n * WAD, collGain: WAD / 100n, yieldGain: 5n * WAD, stashed: WAD / 25n },
			noSp
		];
		chain.userStates = [0n, 0n, 0n, 0n];
		chain.allocations = {};

		const positions = await readLegacyPositions(OTHER.replace('9314', '0000') as `0x${string}`);

		expect(positions.spDeposits).toEqual([
			{ branchId: 0, deposit: 0n, collGain: WAD / 8n, yieldGain: 0n },
			{ branchId: 1, deposit: 3648n * WAD, collGain: WAD / 100n + WAD / 25n, yieldGain: 5n * WAD }
		]);
		expect(hasLegacyPositions(positions)).toBe(true);
	});

	it('flags votes outside the known initiatives', async () => {
		chain.userStates = [0n, 0n, 80n * WAD, 0n];

		const { stake } = await readLegacyPositions(ACCOUNT);

		expect(stake.allocationsKnown).toBe(false);
	});

	it('has no positions for an account with none', async () => {
		chain.sp = [noSp, noSp, noSp];
		chain.userStates = [0n, 0n, 0n, 0n];
		chain.allocations = {};

		const positions = await readLegacyPositions(OTHER.replace('9314', '0000') as `0x${string}`);

		expect(hasLegacyPositions(positions)).toBe(false);
	});

	it('throws when a read fails, rather than showing a position as absent', async () => {
		chain.fail = 'ownerOf';

		await expect(readLegacyPositions(ACCOUNT)).rejects.toThrow();
	});
});

// Owners are read from the TroveNFT and managers from the BorrowerOperations
// the config pins; a TroveManager is not asked which they are, since a close is
// sent to that BorrowerOperations
describe('the legacy branches’ BorrowerOperations and TroveNFT', () => {
	const asked = () =>
		readContracts.mock.calls.flatMap(([, { contracts }]) =>
			(contracts as { address: string; functionName: string }[]).map((c) => [
				c.functionName,
				c.address.toLowerCase()
			])
		);

	it('are not read from the TroveManagers', async () => {
		await readLegacyPositions(ACCOUNT);
		await readLegacyClose(2, 0x2d4an, ACCOUNT);

		expect(
			asked().filter(([name]) => name === 'borrowerOperations' || name === 'troveNFT')
		).toEqual([]);
	});

	it('are the ones the positions read owners and managers from', async () => {
		await readLegacyPositions(ACCOUNT);

		expect(asked()).toContainEqual(['ownerOf', nft(0).toLowerCase()]);
		expect(asked()).toContainEqual(['ownerOf', nft(2).toLowerCase()]);
		expect(asked()).toContainEqual(['removeManagerReceiverOf', bo(0).toLowerCase()]);
		expect(asked()).toContainEqual(['removeManagerReceiverOf', bo(2).toLowerCase()]);
	});

	it('are what a close reads from, and sends to, for a trove with no manager', async () => {
		const state = await readLegacyClose(1, 0xbc7fn, OTHER);

		expect(state.borrowerOperations).toBe(LEGACY.BRANCHES[1].BORROWER_OPERATIONS);
		expect(asked()).toContainEqual(['ownerOf', nft(1).toLowerCase()]);
		expect(asked()).toContainEqual(['removeManagerReceiverOf', bo(1).toLowerCase()]);
	});
});

describe('readLegacyClose', () => {
	it("reads the trove's figures, its owner and the account's legacy BOLD", async () => {
		const state = await readLegacyClose(2, 0x2d4an, ACCOUNT);

		expect(state).toEqual({
			trove: {
				branchId: 2,
				troveId: 0x2d4an,
				debt: 1746n * WAD,
				coll: WAD,
				status: 4,
				shutDown: true,
				leftOnBranch: 1n,
				close: { kind: 'lastTrove' }
			},
			owner: ACCOUNT,
			boldBalance: 12n * WAD,
			borrowerOperations: LEGACY.BRANCHES[2].BORROWER_OPERATIONS
		});
	});

	it("names the trove's owner, not the account asking", async () => {
		const state = await readLegacyClose(0, 0xec52n, ACCOUNT);

		expect(state.owner).toBe(OTHER);
	});

	it('closes through the zapper that is its manager when the branch has other troves', async () => {
		const state = await readLegacyClose(0, 0x65e4n, ACCOUNT);

		expect(state.trove.close).toEqual({ kind: 'zapper', zapper: D929.toLowerCase() });
	});

	// The current contracts let the last trove of a shut-down branch close; the
	// legacy ones were deployed before that. Asked of the rETH branch, shut down
	// with one trove, on 2026-12-20: OnlyOneTroveLeft, and with a second trove in
	// the list the same close went through
	it("refuses a branch's only trove, whether the branch is running or has shut down", async () => {
		const running = await readLegacyClose(1, 0xbc7fn, OTHER);
		expect(running.trove).toMatchObject({ shutDown: false, close: { kind: 'lastTrove' } });

		const shutDown = await readLegacyClose(2, 0x2d4an, ACCOUNT);
		expect(shutDown.trove).toMatchObject({ shutDown: true, close: { kind: 'lastTrove' } });
	});

	it('throws when a read fails, rather than closing on a guess', async () => {
		chain.fail = 'getLatestTroveData';

		await expect(readLegacyClose(2, 0x2d4an, ACCOUNT)).rejects.toThrow();
	});
});

describe('legacyCloseRoute', () => {
	const eth = LEGACY.BRANCHES[0];

	it('closes on BorrowerOperations when the trove has no remove manager', () => {
		expect(legacyCloseRoute(1, 2n, ZERO, ZERO)).toEqual({ kind: 'borrowerOperations' });
	});

	it('closes through a known zapper that is both remove manager and receiver', () => {
		expect(legacyCloseRoute(0, 2n, D929, D929)).toEqual({
			kind: 'zapper',
			zapper: D929.toLowerCase()
		});
		expect(legacyCloseRoute(0, 2n, eth.LEVERAGE_ZAPPER, eth.LEVERAGE_ZAPPER)).toEqual({
			kind: 'zapper',
			zapper: eth.LEVERAGE_ZAPPER
		});
	});

	// Decision P2: refuse a remove manager this app doesn't know
	it('refuses an unknown remove manager, a known one on another branch, or a different receiver', () => {
		expect(legacyCloseRoute(0, 2n, UNKNOWN, UNKNOWN)).toEqual({
			kind: 'unknownManager',
			manager: UNKNOWN
		});
		expect(legacyCloseRoute(2, 2n, D929, D929).kind).toBe('unknownManager');
		expect(legacyCloseRoute(0, 2n, D929, UNKNOWN).kind).toBe('unknownManager');
	});
});

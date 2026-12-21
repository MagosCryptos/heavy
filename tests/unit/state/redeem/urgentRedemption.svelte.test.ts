import { describe, it, expect, vi, beforeEach } from 'vitest';
import { flushSync } from 'svelte';
import { showModel } from '../../../mocks/show.svelte.js';
import type { BranchId, CollateralSymbol } from '#lib/types/index.js';

/**
 * The urgent redemption page's form: which troves it takes BOLD from, in what
 * order the table lists them, and the request that makes. The page's own tests
 * (redeemShutdown.test.ts) drive it by the markup.
 */

const ACCOUNT = '0x1111111111111111111111111111111111111111' as const;
const WAD = 10n ** 18n;
const PRICE = 2000n * WAD;

// At $2000: A absorbs its 1,000 debt, B its 3,000, C about 490 (its collateral is worth less than its debt)
const TROVE_A = { troveId: 0xaaaan, debt: 1000n * WAD, coll: WAD, interestRate: 5n * 10n ** 16n };
const TROVE_B = {
	troveId: 0xbbbbn,
	debt: 3000n * WAD,
	coll: 2n * WAD,
	interestRate: 6n * 10n ** 16n
};
const TROVE_C = {
	troveId: 0xccccn,
	debt: 9000n * WAD,
	coll: WAD / 4n,
	interestRate: 7n * 10n ** 16n
};

const wallet = vi.hoisted(() => ({
	address: undefined as string | undefined,
	isConnected: true,
	// What the wallet holds of BOLD
	boldBalance: null as bigint | null
}));
const prices = vi.hoisted(() => ({ getRawPrice: vi.fn() }));
const fetchTroves = vi.hoisted(() => vi.fn());

vi.mock('#lib/state/index.js', () => ({ wallet, prices }));
vi.mock('#lib/internals/redemption/redeemableTroves.js', () => ({
	fetchRedeemableTroves: fetchTroves
}));

const { UrgentRedemption } = await import('#lib/state/redeem/urgentRedemption.svelte.js');
const { drop, invalidate } = await import('#lib/web3state/index.js');

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

describe('UrgentRedemption', () => {
	beforeEach(() => {
		vi.clearAllMocks();
		wallet.address = ACCOUNT;
		wallet.isConnected = true;
		prices.getRawPrice.mockReturnValue(PRICE);
		wallet.boldBalance = 100_000n * WAD;
		fetchTroves.mockResolvedValue([TROVE_A, TROVE_C, TROVE_B]);
	});

	async function create(
		branch: { branchId: BranchId; symbol: CollateralSymbol } | null = {
			branchId: 1,
			symbol: 'WSTETH'
		}
	) {
		// What the page shows: the troves, and whether it may be sent
		const urgent = showModel(
			() => new UrgentRedemption(() => branch),
			(urgent) => [urgent.troves, urgent.isValid]
		);
		await settle();
		flushSync();
		return urgent;
	}

	it('lists the troves best first, the one that absorbs the most ahead of the largest debt', async () => {
		const urgent = await create();

		expect(urgent.sortedTroves.map((t) => t.troveId)).toEqual([0xbbbbn, 0xaaaan, 0xccccn]);
		// Each with the collateral ratio the price gives it
		expect(urgent.sortedTroves[0]!.icr).toBe((2n * PRICE) / 3000n);
	});

	it('takes the best troves for the amount, and by hand starts from those', async () => {
		const urgent = await create();
		urgent.input.text = '3500';
		flushSync();

		expect(urgent.selection.selectedTroves.map((t) => t.troveId)).toEqual([0xbbbbn, 0xaaaan]);

		urgent.enterManual();
		flushSync();
		expect([...urgent.selected].sort()).toEqual([0xaaaan, 0xbbbbn]);
		expect(urgent.manual).toBe(true);

		urgent.selected.delete(0xbbbbn);
		flushSync();
		expect(urgent.selection.selectedTroves.map((t) => t.troveId)).toEqual([0xaaaan]);
		expect(urgent.selection.actualBoldToRedeem).toBe(1000n * WAD);

		urgent.exitManual();
		flushSync();
		expect(urgent.manual).toBe(false);
		expect(urgent.selected.size).toBe(0);
	});

	it("prices the branch's own collateral", async () => {
		prices.getRawPrice.mockImplementation((symbol: string) =>
			symbol === 'RETH' ? 4000n * WAD : PRICE
		);
		const urgent = await create({ branchId: 2, symbol: 'RETH' });

		expect(urgent.price).toBe(4000n * WAD);
	});

	it('quotes nothing without a price', async () => {
		prices.getRawPrice.mockReturnValue(undefined);
		const urgent = await create();
		urgent.input.text = '1000';
		flushSync();

		expect(urgent.price).toBe(0n);
		expect(urgent.isValid).toBe(false);
		expect(urgent.request(ACCOUNT)).toBeNull();
	});

	it('makes the request the flow signs: the troves taken and the floor under what they pay', async () => {
		const urgent = await create();
		urgent.input.text = '1500';
		urgent.slippagePercent = 2;
		flushSync();
		await settle();
		flushSync();

		// 1,500 BOLD at $2000 with the 2% bonus, less 2% slippage
		const collateral = (1500n * WAD * 102n) / 100n / 2000n;
		expect(urgent.request(ACCOUNT)).toEqual({
			recipeId: 'urgentRedemption',
			account: ACCOUNT,
			branchId: 1,
			boldAmount: 1500n * WAD,
			troveIds: [0xbbbbn],
			minCollateral: (collateral * 98n) / 100n
		});
	});

	it('refuses a request the wallet could not pay for', async () => {
		wallet.boldBalance = 1000n * WAD;
		const urgent = await create();
		urgent.input.text = '1500';
		flushSync();
		await settle();
		flushSync();

		expect(urgent.isValid).toBe(false);
		expect(urgent.request(ACCOUNT)).toBeNull();
	});

	it('refuses a request while no wallet is connected', async () => {
		wallet.isConnected = false;
		const urgent = await create();
		urgent.input.text = '1500';
		flushSync();
		await settle();
		flushSync();

		expect(urgent.selection.actualBoldToRedeem).toBe(1500n * WAD);
		expect(urgent.isValid).toBe(false);
		expect(urgent.request(ACCOUNT)).toBeNull();
	});

	it('refuses a request with no branch to redeem against', async () => {
		const urgent = await create(null);
		urgent.input.text = '1500';
		flushSync();

		expect(urgent.request(ACCOUNT)).toBeNull();
	});

	// The urgent step reverted in its simulation: its troves and floor are not sent again
	it('drops the troves when their terms reverted, requests nothing until they are read again, and keeps the picks', async () => {
		const urgent = await create();
		urgent.input.text = '1500';
		flushSync();
		await settle();
		flushSync();
		urgent.enterManual();
		flushSync();
		expect(urgent.request(ACCOUNT)?.troveIds).toEqual([0xbbbbn]);
		let fresh!: (troves: unknown) => void;
		fetchTroves.mockImplementation(() => new Promise((resolve) => (fresh = resolve)));

		drop(['quotes']);
		flushSync();
		expect(urgent.troves).toEqual([]);
		expect(urgent.request(ACCOUNT)).toBeNull();

		// B has been redeemed down to 1,000 meanwhile
		fresh([TROVE_A, { ...TROVE_B, debt: 1000n * WAD, coll: WAD }, TROVE_C]);
		await settle();
		flushSync();
		expect([...urgent.selected]).toEqual([0xbbbbn]);
		expect(urgent.request(ACCOUNT)).toMatchObject({ troveIds: [0xbbbbn], boldAmount: 1000n * WAD });
	});

	// "Nothing to Redeem" turned into "Loading redeemable troves…" and back
	// once a block
	it('says a branch holds none while its troves are read again', async () => {
		fetchTroves.mockResolvedValue([]);
		const urgent = await create();
		expect(urgent.trovesState).toBe('idle');
		fetchTroves.mockReturnValue(new Promise(() => {}));

		void invalidate();
		flushSync();

		expect(fetchTroves).toHaveBeenCalledTimes(2);
		expect(urgent.trovesState).toBe('idle');
	});

	it('clears the amount and the picks once the redemption is confirmed', async () => {
		const urgent = await create();
		urgent.input.text = '1500';
		flushSync();
		urgent.enterManual();
		flushSync();

		urgent.reset();
		flushSync();

		expect(urgent.input.text).toBe('');
		expect(urgent.manual).toBe(false);
		expect(urgent.selected.size).toBe(0);
	});
});

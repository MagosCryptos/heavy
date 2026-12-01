import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { flushSync } from 'svelte';
import type { Address } from '#lib/types/index.js';
import { invalidate } from '#lib/web3state/invalidation.js';
import { emptyCache, show } from '#lib/web3state/testing.svelte.js';
import { BLOCK_TIME_MS } from '#lib/utils/timing.js';

/**
 * What the wallet state object holds of the tokens the forms spend. The forms
 * are tested with a balance given; these pin when each one is read, for
 * whom, and what reads it again.
 */

const ACCOUNT = '0x1111111111111111111111111111111111111111' as Address;
const OTHER = '0x2222222222222222222222222222222222222222' as Address;
const E18 = 10n ** 18n;

const readers = vi.hoisted(() => ({
	readEthBalance: vi.fn(),
	readBoldBalance: vi.fn(),
	readLqtyBalance: vi.fn(),
	readCollateralBalance: vi.fn()
}));

vi.mock('#lib/internals/web3/index.js', () => ({
	...readers,
	loadWalletStack: vi.fn(),
	rememberedConnection: vi.fn(),
	hasAuthorizedInjectedWallet: vi.fn()
}));

const { wallet } = await import('#lib/state/account/wallet.svelte.js');

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

const stops: (() => void)[] = [];
/** A form shows it from now on, until the test ends */
function shown(read: () => unknown) {
	stops.push(show(read));
	flushSync();
}

beforeEach(() => {
	vi.clearAllMocks();
	emptyCache();
	wallet.address = ACCOUNT;
	readers.readBoldBalance.mockResolvedValue(5n * E18);
	readers.readLqtyBalance.mockResolvedValue(6n * E18);
	readers.readCollateralBalance.mockImplementation(
		async (branchId: number) => BigInt(7 + branchId) * E18
	);
});

afterEach(() => {
	stops.splice(0).forEach((stop) => stop());
	vi.useRealTimers();
});

describe("the wallet's BOLD balance", () => {
	it("is the connected account's, and none without one", async () => {
		shown(() => wallet.boldBalance);
		await settle();
		expect(readers.readBoldBalance).toHaveBeenCalledWith(ACCOUNT);
		expect(wallet.boldBalance).toBe(5n * E18);

		readers.readBoldBalance.mockClear();
		wallet.address = undefined;
		flushSync();
		await settle();

		expect(readers.readBoldBalance).not.toHaveBeenCalled();
		expect(wallet.boldBalance).toBe(null);
	});

	// The Update Loan tab reads it for a repayment only
	it('is not read while nothing shows it', async () => {
		await settle();

		expect(readers.readBoldBalance).not.toHaveBeenCalled();
		expect(wallet.boldBalance).toBe(null);
	});

	it("is never another account's: a switch shows nothing until the new account's is read", async () => {
		shown(() => wallet.boldBalance);
		await settle();
		readers.readBoldBalance.mockReturnValue(new Promise(() => {}));

		wallet.address = OTHER;
		flushSync();
		await settle();

		expect(readers.readBoldBalance).toHaveBeenLastCalledWith(OTHER);
		expect(wallet.boldBalance).toBe(null);
	});

	// A form about to spend it: the close pays an approval before the burn
	it('is asked of the chain anew by freshBoldBalance, and what that read is shown from then on', async () => {
		shown(() => wallet.boldBalance);
		await settle();
		readers.readBoldBalance.mockResolvedValue(1n * E18);

		expect(await wallet.freshBoldBalance()).toBe(1n * E18);
		expect(readers.readBoldBalance).toHaveBeenCalledTimes(2);
		expect(wallet.boldBalance).toBe(1n * E18);
	});
});

describe("the wallet's LQTY balance", () => {
	it("is the connected account's", async () => {
		shown(() => wallet.lqtyBalance);
		await settle();

		expect(readers.readLqtyBalance).toHaveBeenCalledWith(ACCOUNT);
		expect(wallet.lqtyBalance).toBe(6n * E18);
	});
});

describe("the wallet's collateral balance", () => {
	it("is the branch's, and only the branch shown is read", async () => {
		shown(() => wallet.collateralBalance(2));
		await settle();

		expect(readers.readCollateralBalance.mock.calls).toEqual([[2, ACCOUNT]]);
		expect(wallet.collateralBalance(2)).toBe(9n * E18);
		expect(wallet.collateralBalance(0)).toBe(null);
	});

	// The borrow form's collateral picker
	it('is read for the new branch when the form switches', async () => {
		let branchId: 0 | 1 | 2 = 0;
		shown(() => wallet.collateralBalance(branchId));
		await settle();
		expect(readers.readCollateralBalance).toHaveBeenLastCalledWith(0, ACCOUNT);

		stops.splice(0).forEach((stop) => stop());
		branchId = 1;
		shown(() => wallet.collateralBalance(branchId));
		await settle();

		expect(readers.readCollateralBalance).toHaveBeenLastCalledWith(1, ACCOUNT);
		expect(wallet.collateralBalance(1)).toBe(8n * E18);
	});
});

// A transfer from elsewhere changes what the wallet holds with nothing sent
// here: a refusal on an old balance would stand until the page was left
describe.each([
	['BOLD', () => wallet.boldBalance, readers.readBoldBalance],
	['LQTY', () => wallet.lqtyBalance, readers.readLqtyBalance],
	['collateral', () => wallet.collateralBalance(1), readers.readCollateralBalance]
] as const)("the wallet's %s balance", (_name, read, reader) => {
	it('is read again once a block while it is shown', async () => {
		vi.useFakeTimers();
		shown(read);
		await vi.advanceTimersByTimeAsync(0);
		expect(reader).toHaveBeenCalledTimes(1);

		await vi.advanceTimersByTimeAsync(BLOCK_TIME_MS - 1);
		expect(reader).toHaveBeenCalledTimes(1);
		await vi.advanceTimersByTimeAsync(1);
		expect(reader).toHaveBeenCalledTimes(2);
	});

	// It names no tags, so whatever the transaction says it changed
	it('is read again after a transaction of any kind', async () => {
		shown(read);
		await settle();
		reader.mockClear();

		invalidate(['loans', 'earn']);
		await settle();

		expect(reader).toHaveBeenCalledTimes(1);
	});
});

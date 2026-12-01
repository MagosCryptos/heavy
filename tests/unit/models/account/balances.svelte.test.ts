import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { flushSync } from 'svelte';
import { leaveModels, showModel } from '../../../mocks/show.svelte.js';
import type { Address, BranchId } from '#lib/types/index.js';
import { invalidate } from '#lib/query/invalidation.js';
import { BLOCK_TIME_MS } from '#lib/utils/timing.js';

/**
 * The balances the pages read. The pages are tested through the DOM; these
 * pin when each one is read, for whom, and what reads it again.
 */

const ACCOUNT = '0x1111111111111111111111111111111111111111' as const;
const VIEWED = '0x3333333333333333333333333333333333333333' as Address;
const E18 = 10n ** 18n;

const wallet = vi.hoisted(() => ({ address: undefined as string | undefined }));
const readers = vi.hoisted(() => ({
	readBoldBalance: vi.fn(),
	readLqtyBalance: vi.fn(),
	readCollateralBalance: vi.fn(),
	readTokenBalances: vi.fn()
}));

vi.mock('#lib/stores/index.js', () => ({ wallet }));
vi.mock('#lib/internals/web3/index.js', () => readers);

const { walletBoldBalance, walletLqtyBalance, walletCollateralBalance, accountTokenBalances } =
	await import('#lib/models/account/balances.svelte.js');

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

const inputs = $state({ branchId: 0 as BranchId, viewed: VIEWED as Address | null });

afterEach(() => {
	vi.useRealTimers();
});

// Made as a form makes it, and shown as its page shows it, unless told not to
function create<T extends { current: unknown }>(make: () => T, shown = true): T {
	return showModel(make, shown ? (made) => made.current : undefined);
}

beforeEach(() => {
	vi.clearAllMocks();
	wallet.address = ACCOUNT;
	inputs.branchId = 0;
	inputs.viewed = VIEWED;
	readers.readBoldBalance.mockResolvedValue(5n * E18);
	readers.readLqtyBalance.mockResolvedValue(6n * E18);
	readers.readCollateralBalance.mockResolvedValue(7n * E18);
	readers.readTokenBalances.mockResolvedValue([{ symbol: 'ETH', name: 'Ether', balance: E18 }]);
});

describe('walletBoldBalance', () => {
	it("is the connected wallet's, and none without one", async () => {
		const balance = create(() => walletBoldBalance());
		await settle();
		expect(readers.readBoldBalance).toHaveBeenCalledWith(ACCOUNT);
		expect(balance.current).toBe(5n * E18);

		leaveModels();
		readers.readBoldBalance.mockClear();
		wallet.address = undefined;
		const none = create(() => walletBoldBalance());
		await settle();

		expect(readers.readBoldBalance).not.toHaveBeenCalled();
		expect(none.current).toBe(null);
	});

	// The Update Loan tab holds one for a repayment and reads it only then
	it('is not read while nothing shows it', async () => {
		const balance = create(() => walletBoldBalance(), false);
		await settle();

		expect(readers.readBoldBalance).not.toHaveBeenCalled();
		expect(balance.current).toBe(null);
	});

	it('is read again after a transaction changes balances', async () => {
		create(() => walletBoldBalance());
		await settle();
		readers.readBoldBalance.mockClear();

		invalidate(['balances']);
		await settle();

		expect(readers.readBoldBalance).toHaveBeenCalledTimes(1);
	});
});

// A transfer from elsewhere changes what the wallet holds with nothing sent
// here: a refusal on an old balance would stand until the page was left
describe("the wallet's balances", () => {
	it.each([
		['BOLD', () => walletBoldBalance(), readers.readBoldBalance],
		['LQTY', () => walletLqtyBalance(), readers.readLqtyBalance],
		[
			'collateral',
			() => walletCollateralBalance(() => inputs.branchId),
			readers.readCollateralBalance
		]
	] as const)('reads %s again once a block while it is shown', async (_name, make, reader) => {
		vi.useFakeTimers();
		create(make);
		await vi.advanceTimersByTimeAsync(0);
		expect(reader).toHaveBeenCalledTimes(1);

		await vi.advanceTimersByTimeAsync(BLOCK_TIME_MS - 1);
		expect(reader).toHaveBeenCalledTimes(1);
		await vi.advanceTimersByTimeAsync(1);
		expect(reader).toHaveBeenCalledTimes(2);
	});
});

describe('walletLqtyBalance', () => {
	it('is read for the wallet, and again after a transaction', async () => {
		const balance = create(() => walletLqtyBalance());
		await settle();
		expect(readers.readLqtyBalance).toHaveBeenCalledWith(ACCOUNT);
		expect(balance.current).toBe(6n * E18);

		readers.readLqtyBalance.mockClear();
		invalidate(['balances']);
		await settle();
		expect(readers.readLqtyBalance).toHaveBeenCalledTimes(1);
	});
});

describe('walletCollateralBalance', () => {
	it("is the branch's, read again when the branch changes", async () => {
		create(() => walletCollateralBalance(() => inputs.branchId));
		await settle();
		expect(readers.readCollateralBalance).toHaveBeenLastCalledWith(0, ACCOUNT);

		inputs.branchId = 2;
		flushSync();
		await settle();
		expect(readers.readCollateralBalance).toHaveBeenLastCalledWith(2, ACCOUNT);
	});

	it('is read again after a transaction changes balances', async () => {
		create(() => walletCollateralBalance(() => inputs.branchId));
		await settle();
		readers.readCollateralBalance.mockClear();

		invalidate(['balances']);
		await settle();

		expect(readers.readCollateralBalance).toHaveBeenCalledTimes(1);
	});
});

describe('accountTokenBalances', () => {
	it('is read for the account shown, not the wallet', async () => {
		const balances = create(() => accountTokenBalances(() => inputs.viewed));
		await settle();

		expect(readers.readTokenBalances).toHaveBeenCalledWith(VIEWED);
		expect(balances.current).toEqual([{ symbol: 'ETH', name: 'Ether', balance: E18 }]);
	});

	it('is not read, and is empty, while no account is shown', async () => {
		inputs.viewed = null;
		const balances = create(() => accountTokenBalances(() => inputs.viewed));
		await settle();

		expect(readers.readTokenBalances).not.toHaveBeenCalled();
		expect(balances.current).toBe(null);
	});

	// A transfer from elsewhere changes them with nothing sent from here
	it('is read again once a block while the page shows it', async () => {
		vi.useFakeTimers();
		create(() => accountTokenBalances(() => inputs.viewed));
		await vi.advanceTimersByTimeAsync(0);
		expect(readers.readTokenBalances).toHaveBeenCalledTimes(1);

		await vi.advanceTimersByTimeAsync(BLOCK_TIME_MS);

		expect(readers.readTokenBalances).toHaveBeenCalledTimes(2);
		vi.useRealTimers();
	});

	it('is read again after a transaction changes balances', async () => {
		create(() => accountTokenBalances(() => inputs.viewed));
		await settle();
		readers.readTokenBalances.mockClear();

		invalidate(['balances']);
		await settle();

		expect(readers.readTokenBalances).toHaveBeenCalledTimes(1);
	});
});

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { BLOCK_TIME_MS } from '#lib/utils/timing.js';
import { flushSync } from 'svelte';
import { invalidate } from '#lib/web3state/invalidation.js';
import type { LegacyPositions } from '#lib/internals/legacy/positions.js';
import type { LegacyTrove } from '#lib/internals/protocol/rules.js';
import { settled } from '../mocks/settled.js';
import { show } from '#lib/web3state/testing.svelte.js';
import { createReactiveState } from '../mocks/reactiveState.svelte.js';

/** The connected account's V2-Legacy positions, behind the banner and /legacy */

const A = '0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa' as const;
const B = '0xbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb' as const;

const readLegacyPositions = vi.fn<(account: string) => Promise<LegacyPositions>>();
vi.mock('#lib/internals/legacy/positions.js', async (importOriginal) => ({
	...(await importOriginal<typeof import('#lib/internals/legacy/positions.js')>()),
	readLegacyPositions: (account: string) => readLegacyPositions(account)
}));
let enabled = true;
vi.mock('#lib/internals/web3/env.js', async (importOriginal) => ({
	...(await importOriginal<typeof import('#lib/internals/web3/env.js')>()),
	isLegacyCheckEnabled: () => enabled
}));

// The wallet, with an address the state object's source tracks
const wallet = createReactiveState<{ address: `0x${string}` | undefined }>({ address: undefined });
vi.mock('#lib/state/account/wallet.svelte.js', () => ({
	wallet: {
		get address() {
			return wallet.address;
		}
	}
}));

const { legacy } = await import('#lib/state/legacy/legacy.svelte.js');

function positions(staked: bigint): LegacyPositions {
	return {
		branches: [],
		troves: [],
		spDeposits: [],
		stake: { staked, allocated: 0n, votedInitiatives: [], allocationsKnown: true },
		boldBalance: 0n
	};
}

// The stops of what a test showed, ended after it
const stops: (() => void)[] = [];

/** The banner is on screen from now on, as on every page, and the /legacy page with it: showing them is what reads them */
function shown() {
	stops.push(show(() => [legacy.hasAny, legacy.positions]));
}

/** The wallet connects as, or switches to, an account (or disconnects) */
function connect(account: `0x${string}` | undefined) {
	wallet.address = account;
	flushSync();
}

beforeEach(() => {
	wallet.address = undefined;
	readLegacyPositions.mockReset();
	enabled = true;
	vi.spyOn(console, 'error').mockImplementation(() => {});
});

afterEach(() => {
	stops.splice(0).forEach((stop) => stop());
});

const WAD = 10n ** 18n;

const loan: LegacyTrove = {
	branchId: 0,
	troveId: 1n,
	debt: 100n * WAD,
	coll: WAD,
	status: 1,
	shutDown: false,
	leftOnBranch: 3n,
	close: { kind: 'borrowerOperations' }
};

describe('legacy state object', () => {
	it("blocks a close the account's legacy BOLD can't repay, once its balance is read", async () => {
		// Nothing read yet: the balance counts as none
		expect(legacy.closeBlocker(loan)).toContain('this account has 0.00.');

		readLegacyPositions.mockResolvedValue({
			...positions(0n),
			troves: [loan],
			boldBalance: 1001n * (WAD / 10n)
		});
		connect(A);
		shown();
		await settled();
		expect(legacy.closeBlocker(loan)).toBeNull();

		readLegacyPositions.mockResolvedValue({
			...positions(0n),
			troves: [loan],
			boldBalance: 99n * WAD
		});
		legacy.refresh();
		await settled();
		expect(legacy.closeBlocker(loan)).toContain(
			'Closing it repays 100.00 legacy BOLD and the interest until it lands, 0.1% more, and this account has 99.00.'
		);
	});

	it("holds the connected account's positions, read as the banner shows them, and whether it has any", async () => {
		readLegacyPositions.mockResolvedValue(positions(5n));
		connect(A);
		expect(readLegacyPositions).not.toHaveBeenCalled();
		shown();
		await settled();

		expect(readLegacyPositions).toHaveBeenCalledWith(A);
		expect(legacy.hasAny).toBe(true);

		// The page's alert's Retry
		readLegacyPositions.mockResolvedValue(positions(0n));
		legacy.refresh();
		await settled();
		expect(legacy.hasAny).toBe(false);
	});

	// The banner shows them for the whole session, so a visit to the page
	// read nothing by itself: the page asked for a refresh from an effect
	it('reads them again at each visit to the page, with the banner on screen all along', async () => {
		readLegacyPositions.mockResolvedValue(positions(5n));
		connect(A);
		stops.push(show(() => legacy.hasAny));
		await settled();
		expect(readLegacyPositions).toHaveBeenCalledTimes(1);

		// The stake was withdrawn elsewhere since the wallet connected
		readLegacyPositions.mockResolvedValue(positions(0n));
		const leave = show(() => [legacy.positions, legacy.loading, legacy.error]);
		await settled();
		expect(readLegacyPositions).toHaveBeenCalledTimes(2);
		expect(legacy.positions).toEqual(positions(0n));
		expect(legacy.hasAny).toBe(false);

		leave();
		await settled();
		stops.push(show(() => legacy.positions));
		await settled();
		expect(readLegacyPositions).toHaveBeenCalledTimes(3);
	});

	// The read walks every legacy branch, and the banner is on every page
	it('is not read again by the block, however long the banner is up', async () => {
		vi.useFakeTimers();
		try {
			readLegacyPositions.mockResolvedValue(positions(5n));
			connect(A);
			shown();
			await settled();

			await vi.advanceTimersByTimeAsync(3 * BLOCK_TIME_MS);

			expect(readLegacyPositions).toHaveBeenCalledTimes(1);
		} finally {
			vi.useRealTimers();
		}
	});

	it('reads once for the banner and the page that come up together', async () => {
		readLegacyPositions.mockResolvedValue(positions(5n));
		connect(A);
		shown();
		await settled();

		expect(readLegacyPositions).toHaveBeenCalledTimes(1);
	});

	it("reads the account's as a wallet connects or switches, with the banner already on screen", async () => {
		readLegacyPositions.mockImplementation((account) =>
			Promise.resolve(positions(account === A ? 5n : 0n))
		);
		shown();
		await settled();
		expect(readLegacyPositions).not.toHaveBeenCalled();

		connect(A);
		await settled();
		expect(legacy.hasAny).toBe(true);

		connect(B);
		await settled();
		expect(readLegacyPositions).toHaveBeenLastCalledWith(B);
		expect(legacy.hasAny).toBe(false);
	});

	it("doesn't let a slow read for the previous account land over the current one", async () => {
		let resolveA: (p: LegacyPositions) => void = () => {};
		readLegacyPositions.mockImplementation((account) =>
			account === A
				? new Promise((resolve) => (resolveA = resolve))
				: Promise.resolve(positions(0n))
		);
		connect(A);
		shown();
		connect(B);
		await settled();
		resolveA(positions(5n));
		await settled();

		expect(legacy.hasAny).toBe(false);
		expect(legacy.loading).toBe(false);
	});

	it("shows nothing of another account's as soon as the wallet switches", async () => {
		readLegacyPositions.mockResolvedValue(positions(5n));
		connect(A);
		shown();
		await settled();
		readLegacyPositions.mockReturnValue(new Promise(() => {}));
		connect(B);

		expect(legacy.positions).toBe(null);
		expect(legacy.loading).toBe(true);
	});

	it('shows none once the wallet disconnects', async () => {
		readLegacyPositions.mockResolvedValue(positions(5n));
		connect(A);
		shown();
		await settled();

		connect(undefined);

		expect(legacy.positions).toBe(null);
		expect(legacy.hasAny).toBe(false);
	});

	it('says when the read failed', async () => {
		readLegacyPositions.mockRejectedValue(new Error('429'));
		connect(A);
		shown();
		await settled();

		expect(legacy.error?.message).toBe('429');
		expect(legacy.positions).toBe(null);
	});

	it('reads nothing when the check is off', async () => {
		enabled = false;
		connect(A);
		shown();
		legacy.refresh();
		await settled();

		expect(readLegacyPositions).not.toHaveBeenCalled();
	});

	describe('invalidation', () => {
		it('reads the positions of the account again when a transaction changes them', async () => {
			readLegacyPositions.mockResolvedValue(positions(5n));
			connect(A);
			shown();
			await settled();

			readLegacyPositions.mockResolvedValue(positions(0n));
			await invalidate(['legacy']);

			expect(readLegacyPositions).toHaveBeenLastCalledWith(A);
			expect(legacy.hasAny).toBe(false);
		});

		// The read walks every legacy branch
		it('reads nothing after a transaction that leaves Legacy as it was', async () => {
			readLegacyPositions.mockResolvedValue(positions(5n));
			connect(A);
			shown();
			await settled();
			readLegacyPositions.mockClear();

			await invalidate(['loans', 'balances', 'earn', 'stake']);

			expect(readLegacyPositions).not.toHaveBeenCalled();
		});

		it('reads again after a read that failed', async () => {
			vi.spyOn(console, 'error').mockImplementation(() => {});
			readLegacyPositions.mockRejectedValue(new Error('rpc down'));
			connect(A);
			shown();
			await settled();
			expect(legacy.positions).toBeNull();

			readLegacyPositions.mockResolvedValue(positions(5n));
			await invalidate(['legacy']);

			expect(legacy.hasAny).toBe(true);
		});

		it('reads nothing while nothing shows them', async () => {
			connect(A);

			await invalidate(['legacy']);

			expect(readLegacyPositions).not.toHaveBeenCalled();
		});

		it('reads nothing once the account is gone', async () => {
			readLegacyPositions.mockResolvedValue(positions(5n));
			connect(A);
			shown();
			await settled();
			connect(undefined);
			readLegacyPositions.mockClear();

			await invalidate(['legacy']);

			expect(readLegacyPositions).not.toHaveBeenCalled();
		});
	});
});

import { describe, it, expect, beforeEach, vi } from 'vitest';
import { invalidate } from '#lib/utils/reactive/invalidation.js';
import type { LegacyPositions } from '#lib/internals/legacy/positions.js';
import type { LegacyTrove } from '#lib/internals/protocol/rules.js';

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

const { legacy } = await import('#lib/stores/legacy.svelte.js');

function positions(staked: bigint): LegacyPositions {
	return {
		branches: [],
		troves: [],
		spDeposits: [],
		stake: { staked, allocated: 0n, votedInitiatives: [], allocationsKnown: true },
		boldBalance: 0n
	};
}

beforeEach(() => {
	legacy.clear();
	readLegacyPositions.mockReset();
	enabled = true;
	vi.spyOn(console, 'error').mockImplementation(() => {});
});

const WAD = 10n ** 18n;

const loan: LegacyTrove = {
	branchId: 0,
	troveId: 1n,
	debt: 100n * WAD,
	coll: WAD,
	status: 1,
	close: { kind: 'borrowerOperations' }
};

describe('legacy store', () => {
	it("blocks a close the account's legacy BOLD can't repay, once its balance is read", async () => {
		// Nothing read yet: the balance counts as none
		expect(legacy.closeBlocker(loan)).toContain('this account has 0.00.');

		readLegacyPositions.mockResolvedValue({
			...positions(0n),
			troves: [loan],
			boldBalance: 1001n * (WAD / 10n)
		});
		await legacy.fetch(A);
		expect(legacy.closeBlocker(loan)).toBeNull();

		readLegacyPositions.mockResolvedValue({
			...positions(0n),
			troves: [loan],
			boldBalance: 99n * WAD
		});
		await legacy.fetch(A);
		expect(legacy.closeBlocker(loan)).toContain(
			'Closing it repays 100.00 legacy BOLD and the interest until it lands, 0.1% more, and this account has 99.00.'
		);
	});

	it("holds the account's positions, and whether it has any", async () => {
		readLegacyPositions.mockResolvedValue(positions(5n));
		await legacy.fetch(A);

		expect(readLegacyPositions).toHaveBeenCalledWith(A);
		expect(legacy.hasAny).toBe(true);

		readLegacyPositions.mockResolvedValue(positions(0n));
		await legacy.fetch(A);
		expect(legacy.hasAny).toBe(false);
	});

	it("doesn't let a slow read for the previous account land over the current one", async () => {
		let resolveA: (p: LegacyPositions) => void = () => {};
		readLegacyPositions.mockImplementation((account) =>
			account === A
				? new Promise((resolve) => (resolveA = resolve))
				: Promise.resolve(positions(0n))
		);
		const slow = legacy.fetch(A);
		await legacy.fetch(B);
		resolveA(positions(5n));
		await slow;

		expect(legacy.hasAny).toBe(false);
		expect(legacy.loading).toBe(false);
	});

	it("drops another account's positions as soon as it starts reading", async () => {
		readLegacyPositions.mockResolvedValue(positions(5n));
		await legacy.fetch(A);
		readLegacyPositions.mockReturnValue(new Promise(() => {}));
		void legacy.fetch(B);

		expect(legacy.positions).toBe(null);
		expect(legacy.loading).toBe(true);
	});

	it('says when the read failed', async () => {
		readLegacyPositions.mockRejectedValue(new Error('429'));
		await legacy.fetch(A);

		expect(legacy.error?.message).toBe('429');
		expect(legacy.positions).toBe(null);
	});

	it('reads nothing when the check is off', async () => {
		enabled = false;
		await legacy.fetch(A);

		expect(readLegacyPositions).not.toHaveBeenCalled();
	});

	describe('invalidation', () => {
		it('reads the positions of the account again when a transaction changes them', async () => {
			readLegacyPositions.mockResolvedValue(positions(5n));
			await legacy.fetch(A);

			readLegacyPositions.mockResolvedValue(positions(0n));
			await invalidate(['legacy']);

			expect(readLegacyPositions).toHaveBeenLastCalledWith(A);
			expect(legacy.hasAny).toBe(false);
		});

		it('reads again after a read that failed', async () => {
			vi.spyOn(console, 'error').mockImplementation(() => {});
			readLegacyPositions.mockRejectedValue(new Error('rpc down'));
			await legacy.fetch(A);
			expect(legacy.positions).toBeNull();

			readLegacyPositions.mockResolvedValue(positions(5n));
			await invalidate(['legacy']);

			expect(legacy.hasAny).toBe(true);
		});

		it('reads nothing when no account has been read', async () => {
			await invalidate(['legacy']);

			expect(readLegacyPositions).not.toHaveBeenCalled();
		});

		it('reads nothing once the account is gone', async () => {
			readLegacyPositions.mockResolvedValue(positions(5n));
			await legacy.fetch(A);
			legacy.clear();
			readLegacyPositions.mockClear();

			await invalidate(['legacy']);

			expect(readLegacyPositions).not.toHaveBeenCalled();
		});
	});
});

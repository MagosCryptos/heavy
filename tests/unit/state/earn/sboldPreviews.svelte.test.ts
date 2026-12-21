import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { flushSync } from 'svelte';
import { leaveModels, showModel } from '../../../mocks/show.svelte.js';
import { BLOCK_TIME_MS, INPUT_DEBOUNCE_MS } from '#lib/utils/timing.js';

/**
 * What a typed amount would turn into, on the sBOLD page: read for what is
 * typed once typing has paused, and again once a block, since the vault's
 * rate moves.
 */

const vault = vi.hoisted(() => ({ previewSboldDeposit: vi.fn(), previewSboldRedeem: vi.fn() }));
vi.mock('#lib/internals/sbold/vault.js', () => vault);

const { valueOfSboldDepositPreview, valueOfSboldRedeemPreview } =
	await import('#lib/state/earn/sboldPreviews.svelte.js');

describe.each([
	['a deposit', valueOfSboldDepositPreview, vault.previewSboldDeposit],
	['a redeem', valueOfSboldRedeemPreview, vault.previewSboldRedeem]
] as const)('the preview of %s', (_name, make, reader) => {
	const typed = $state({ amount: 0n });
	const tick = (ms = 0) => vi.advanceTimersByTimeAsync(ms);

	beforeEach(() => {
		vi.useFakeTimers();
		typed.amount = 0n;
		reader.mockReset().mockImplementation(async (amount: bigint) => ({ out: amount * 2n }));
	});

	afterEach(() => vi.useRealTimers());

	const create = () =>
		showModel(
			() => make(() => typed.amount),
			(preview) => [preview.current, preview.loading]
		);

	it('is nothing, and is not loading, while no amount is typed', async () => {
		const preview = create();
		await tick(INPUT_DEBOUNCE_MS);

		expect(preview.loading).toBe(false);
		expect(preview.current).toBe(null);
		expect(reader).not.toHaveBeenCalled();
	});

	it('is read for the amount typed once typing has paused, and again once a block', async () => {
		const preview = create();
		typed.amount = 5n;
		flushSync();
		expect(preview.loading).toBe(true);

		await tick(INPUT_DEBOUNCE_MS - 1);
		expect(reader).not.toHaveBeenCalled();
		await tick(1);
		expect(reader).toHaveBeenCalledExactlyOnceWith(5n);
		expect(preview.current).toEqual({ out: 10n });

		await tick(BLOCK_TIME_MS);
		expect(reader).toHaveBeenCalledTimes(2);
	});

	it('is nothing on a visit back to the page until it is read again', async () => {
		typed.amount = 5n;
		create();
		await tick(INPUT_DEBOUNCE_MS);
		leaveModels();
		await tick();

		const preview = create();
		expect(preview.current).toBe(null);
		await tick(INPUT_DEBOUNCE_MS);
		expect(preview.current).toEqual({ out: 10n });
	});
});

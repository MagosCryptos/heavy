import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { flushSync } from 'svelte';
import { drop, invalidate } from '#lib/web3state/index.js';
import { leaveModels, showModel } from '../../../mocks/show.svelte.js';
import { BLOCK_TIME_MS } from '#lib/utils/timing.js';

/**
 * The bribes the wallet can claim: a scan of every completed epoch of every
 * bribe initiative, for the account and the epoch on screen. Too many reads
 * for each block, so it is scanned as the page comes to show it and after a
 * transaction, and stopped once what it was for is no longer shown.
 */

const FIRST = '0x1111111111111111111111111111111111111111';
const SECOND = '0x2222222222222222222222222222222222222222';
const BRIBED = { address: '0x00000000000000000000000000000000000000b1', isBribeInitiative: true };
const PLAIN = { address: '0x00000000000000000000000000000000000000b2', isBribeInitiative: false };

const shown = vi.hoisted(() => ({ account: undefined as string | undefined }));
vi.mock('#lib/state/index.js', () => ({
	wallet: {
		get address() {
			return shown.account;
		}
	},
	governance: {
		governanceState: { epoch: 7n, epochStart: 1000n },
		initiatives: [BRIBED, PLAIN],
		initiativeBribes: {}
	}
}));

const scanBribes = vi.hoisted(() => vi.fn());
vi.mock('#lib/state/governance/bribeScan.js', () => ({ scanBribes }));

const { valueOfWalletClaimableBribes } =
	await import('#lib/state/governance/walletClaimableBribes.svelte.js');

describe('valueOfWalletClaimableBribes', () => {
	// A $state the wallet's address follows, so that changing it scans again
	const connected = $state({ address: FIRST as string | undefined });
	const tick = (ms = 0) => vi.advanceTimersByTimeAsync(ms);

	beforeEach(() => {
		vi.useFakeTimers();
		connected.address = FIRST;
		Object.defineProperty(shown, 'account', { get: () => connected.address, configurable: true });
		scanBribes.mockReset().mockResolvedValue({ claimable: [{ epoch: 6n }], unread: [] });
	});

	afterEach(() => vi.useRealTimers());

	const create = () => showModel(valueOfWalletClaimableBribes, (bribes) => bribes.current);

	it('scans for the account and the epoch on screen, over the initiatives that take bribes', async () => {
		const bribes = create();
		await tick();

		expect(scanBribes).toHaveBeenCalledTimes(1);
		expect(scanBribes.mock.calls[0]![0]).toMatchObject({
			account: FIRST,
			epoch: 7n,
			epochStart: 1000n,
			initiatives: [BRIBED]
		});
		expect(bribes.current).toEqual({ claimable: [{ epoch: 6n }], unread: [] });
	});

	it('is not scanned again by the block, and is after a transaction', async () => {
		create();
		await tick();

		await tick(3 * BLOCK_TIME_MS);
		expect(scanBribes).toHaveBeenCalledTimes(1);

		await invalidate(['stake']);
		expect(scanBribes).toHaveBeenCalledTimes(2);
	});

	// Too many reads for a transaction that changes no stake
	it('is not scanned again after a transaction that leaves the stake as it was', async () => {
		create();
		await tick();

		await invalidate(['loans', 'balances', 'earn']);

		expect(scanBribes).toHaveBeenCalledTimes(1);
	});

	// The epochs a claim names come from the scan, so the same claim reverts
	// again: "Start again" must find what a new scan says
	it('is dropped, and scanned again, once a claim built from it reverts', async () => {
		const bribes = create();
		await tick();
		scanBribes.mockReturnValueOnce(new Promise(() => {}));

		drop(['quotes']);
		flushSync();

		expect(bribes.current).toBe(null);
		expect(scanBribes).toHaveBeenCalledTimes(2);
	});

	it('shows no bribe from an earlier visit to the page while they are scanned again', async () => {
		create();
		await tick();
		leaveModels();
		await tick();

		scanBribes.mockReturnValueOnce(new Promise(() => {}));
		expect(create().current).toBe(null);
	});

	it('stops the scan of the account the wallet left, and scans for the new one', async () => {
		scanBribes.mockReturnValueOnce(new Promise(() => {}));
		const bribes = create();
		await tick();
		const { signal } = scanBribes.mock.calls[0]![0] as { signal: AbortSignal };
		expect(signal.aborted).toBe(false);

		connected.address = SECOND;
		flushSync();
		await tick();

		expect(signal.aborted).toBe(true);
		expect(scanBribes.mock.calls[1]![0]).toMatchObject({ account: SECOND });
		expect(bribes.current).toEqual({ claimable: [{ epoch: 6n }], unread: [] });
	});

	it('scans nothing without an account', async () => {
		connected.address = undefined;
		const bribes = create();
		await tick();

		expect(scanBribes).not.toHaveBeenCalled();
		expect(bribes.current).toBe(null);
	});
});

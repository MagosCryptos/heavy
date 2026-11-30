import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { flushSync } from 'svelte';

/**
 * The redeem page's form: the simulation for the amount and limit on screen,
 * the fee it shows, and the request it makes. The page's own tests
 * (redeemPage.test.ts) drive it by the markup.
 */

const ACCOUNT = '0x1111111111111111111111111111111111111111' as const;
const WAD = 10n ** 18n;

const wallet = vi.hoisted(() => ({ address: undefined as string | undefined, isConnected: true }));
const readBalance = vi.hoisted(() => vi.fn());
const simulateRedemption = vi.hoisted(() => vi.fn());

vi.mock('#lib/stores/index.js', () => ({ wallet }));
vi.mock('#lib/internals/web3/index.js', () => ({ readBoldBalance: readBalance }));
vi.mock('#lib/internals/redemption/truncate.js', () => ({ simulateRedemption }));
vi.mock('#lib/internals/redemption/redeemableTroves.js', () => ({
	fetchRedeemableTroves: vi.fn()
}));

const { RedeemForm } = await import('#lib/models/redeem/redeemForm.svelte.js');
const { invalidate } = await import('#lib/query/index.js');

let destroy: (() => void) | undefined;

async function create() {
	let form!: InstanceType<typeof RedeemForm>;
	destroy = $effect.root(() => {
		form = new RedeemForm();
		// What the page shows: the simulation, and whether it may be sent
		$effect(() => void [form.simulation, form.isValid]);
	});
	flushSync();
	return form;
}

/** Types an amount and lets the debounced simulation land */
async function type(form: InstanceType<typeof RedeemForm>, text: string) {
	form.input.text = text;
	flushSync();
	await vi.advanceTimersByTimeAsync(300);
	flushSync();
}

describe('RedeemForm', () => {
	beforeEach(() => {
		vi.useFakeTimers();
		vi.clearAllMocks();
		wallet.address = ACCOUNT;
		wallet.isConnected = true;
		readBalance.mockResolvedValue(10_000n * WAD);
		simulateRedemption.mockResolvedValue({
			truncatedBold: 1000n * WAD,
			feePct: 5n * 10n ** 15n,
			collRedeemed: [WAD, 0n, 0n]
		});
	});

	afterEach(() => {
		destroy?.();
		destroy = undefined;
		vi.useRealTimers();
	});

	it('shows the fee of the simulation as a percentage', async () => {
		const form = await create();
		expect(form.feePercent).toBeNull();

		await type(form, '1000');

		expect(form.feePercent).toBe(0.5);
	});

	it('shows no simulation for an amount it was not taken for', async () => {
		const form = await create();
		await type(form, '1000');
		expect(form.simulation).not.toBeNull();

		form.input.text = '2000';
		flushSync();
		expect(form.simulation).toBeNull();

		form.input.text = '1000';
		form.maxIterations = 3;
		flushSync();
		expect(form.simulation).toBeNull();
	});

	it('sends what the iteration limit lets it redeem, with the terms it was shown', async () => {
		simulateRedemption.mockResolvedValue({
			truncatedBold: 600n * WAD,
			feePct: 5n * 10n ** 15n,
			collRedeemed: [WAD, 0n, 0n]
		});
		const form = await create();
		await type(form, '1000');

		expect(form.plan?.isTruncated).toBe(true);
		expect(form.submitAmount).toBe(600n * WAD);
		expect(form.request(ACCOUNT)).toMatchObject({
			flowId: 'redeemBold',
			account: ACCOUNT,
			amount: 600n * WAD,
			maxIterationsPerCollateral: form.maxIterations,
			feePct: 5n * 10n ** 15n,
			collRedeemed: [WAD, 0n, 0n]
		});
	});

	// The redeem step reverted in its simulation: Start again must not send the same fee and floors
	it('drops the simulation when its terms reverted, and requests only with fresh ones', async () => {
		const form = await create();
		await type(form, '1000');
		expect(form.request(ACCOUNT)).not.toBeNull();
		let fresh!: (value: unknown) => void;
		simulateRedemption.mockImplementation(() => new Promise((resolve) => (fresh = resolve)));

		await invalidate(['quotes']);
		flushSync();
		expect(form.simulation).toBeNull();
		expect(form.request(ACCOUNT)).toBeNull();

		fresh({ truncatedBold: 1000n * WAD, feePct: 6n * 10n ** 15n, collRedeemed: [0n, WAD, 0n] });
		await vi.advanceTimersByTimeAsync(0);
		expect(form.request(ACCOUNT)).toMatchObject({
			feePct: 6n * 10n ** 15n,
			collRedeemed: [0n, WAD, 0n]
		});
	});

	it('makes no request while the wallet is not connected or has not read the balance', async () => {
		wallet.isConnected = false;
		const form = await create();
		await type(form, '1000');

		expect(form.simulation).not.toBeNull();
		expect(form.isValid).toBe(false);
		expect(form.request(ACCOUNT)).toBeNull();
	});
});

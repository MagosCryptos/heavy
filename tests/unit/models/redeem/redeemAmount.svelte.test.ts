import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { flushSync } from 'svelte';
import { INVALID_NUMBER_MESSAGE } from '#lib/utils/decimal.js';
import { invalidate } from '#lib/query/invalidation.js';

/**
 * The BOLD amount the two redemption pages share (backlog N45): what was
 * typed, and the wallet balance it is held against.
 */

const ACCOUNT = '0x1111111111111111111111111111111111111111' as const;
const E18 = 10n ** 18n;

const wallet = vi.hoisted(() => ({
	address: undefined as string | undefined,
	isConnected: true
}));
const readBalance = vi.hoisted(() => vi.fn());

vi.mock('#lib/stores/index.js', () => ({ wallet }));
vi.mock('#lib/internals/web3/index.js', () => ({ readBoldBalance: readBalance }));

const { RedeemAmount } = await import('#lib/models/redeem/redeemAmount.svelte.js');

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

describe('RedeemAmount', () => {
	let destroy: (() => void) | undefined;

	beforeEach(() => {
		vi.clearAllMocks();
		wallet.address = ACCOUNT;
		wallet.isConnected = true;
		readBalance.mockResolvedValue(1000n * E18);
	});

	afterEach(() => {
		destroy?.();
		destroy = undefined;
	});

	function create() {
		let input!: InstanceType<typeof RedeemAmount>;
		destroy = $effect.root(() => {
			input = new RedeemAmount();
			$effect(() => void input.max);
		});
		flushSync();
		return input;
	}

	const type = (input: { text: string }, text: string) => {
		input.text = text;
		flushSync();
	};

	describe('what was typed', () => {
		it('starts empty, which is nothing', () => {
			const input = create();

			expect(input.text).toBe('');
			expect(input.amount).toBe(0n);
		});

		it('is read exactly, with either decimal separator', () => {
			const input = create();

			type(input, '1.5');
			expect(input.amount).toBe(15n * 10n ** 17n);
			type(input, '2,25');
			expect(input.amount).toBe(225n * 10n ** 16n);
		});

		it('is nothing when it is not a number', () => {
			const input = create();
			type(input, '1.x');

			expect(input.amount).toBe(0n);
		});
	});

	describe('the balance', () => {
		it('is read for the account', async () => {
			const input = create();
			await settle();

			expect(readBalance).toHaveBeenCalledWith(ACCOUNT);
			expect(input.balance.current).toBe(1000n * E18);
		});

		it('is not read without an account', async () => {
			wallet.address = undefined;
			const input = create();
			await settle();

			expect(readBalance).not.toHaveBeenCalled();
			expect(input.balance.current).toBe(null);
		});

		it('is read again when a transaction changes the balances', async () => {
			const input = create();
			await settle();
			readBalance.mockResolvedValue(200n * E18);

			await invalidate(['balances']);
			flushSync();
			await settle();

			expect(readBalance).toHaveBeenCalledTimes(2);
			expect(input.balance.current).toBe(200n * E18);
		});

		it('is cleared when a redemption is confirmed', async () => {
			const input = create();
			await settle();
			type(input, '800');

			input.reset();

			expect(input.text).toBe('');
		});
	});

	describe('Max', () => {
		it('is empty until the balance is read', () => {
			readBalance.mockReturnValue(new Promise(() => {}));
			const input = create();

			expect(input.max).toBe('');
		});

		it('is the balance', async () => {
			const input = create();
			await settle();

			expect(input.max).toBe('1000');
		});
	});

	describe('holding less than the amount', () => {
		it('is true over the balance, and not at it', async () => {
			const input = create();
			await settle();

			expect(input.isShort(1000n * E18 + 1n)).toBe(true);
			expect(input.isShort(1000n * E18)).toBe(false);
			expect(input.isShort(0n)).toBe(false);
		});

		it('is not judged before the balance is read', () => {
			readBalance.mockReturnValue(new Promise(() => {}));
			const input = create();

			expect(input.isShort(10n ** 30n)).toBe(false);
		});

		it('is not judged for a wallet that is not connected', async () => {
			wallet.isConnected = false;
			const input = create();
			await settle();

			expect(input.isShort(10n ** 30n)).toBe(false);
		});
	});

	describe('the error', () => {
		it('is empty for an amount the wallet covers', async () => {
			const input = create();
			await settle();
			type(input, '500');

			expect(input.error(500n * E18)).toBe('');
		});

		it('names the shortfall', async () => {
			const input = create();
			await settle();
			type(input, '1500');

			expect(input.error(1500n * E18)).toBe('Insufficient BOLD balance');
		});

		it('says first that the text is not a number', async () => {
			const input = create();
			await settle();
			type(input, '1.x');

			expect(input.error(10n ** 30n)).toBe(INVALID_NUMBER_MESSAGE);
		});
	});
});

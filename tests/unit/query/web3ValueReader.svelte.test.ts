import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { flushSync } from 'svelte';
import { invalidate, Web3Value } from '#lib/query/index.js';
import { shareCalls } from '#lib/query/calls.js';
import { BLOCK_TIME_MS, SLOW_REFRESH_MS } from '#lib/utils/timing.js';
import { emptyCache } from '../../mocks/queryCache.js';
import { show } from '../../mocks/show.svelte.js';

const ALICE = '0xAbCdEf0123456789aBcDeF0123456789AbCdEf01';
const BOB = '0x00000000000000000000000000000000000000b0';

// A value made from a reader and what it is called with: no key is named
describe('a Web3Value made from a reader', () => {
	let stops: (() => void)[] = [];
	const tick = (ms = 0) => vi.advanceTimersByTimeAsync(ms);

	beforeEach(() => {
		vi.useFakeTimers();
	});

	afterEach(async () => {
		stops.splice(0).forEach((stop) => stop());
		await tick();
		emptyCache();
		vi.useRealTimers();
	});

	function shown(value: { current: unknown }) {
		stops.push(show(() => value.current));
	}

	// The account is a $state `of` reads, as a store's reads the wallet
	function forAccount<T>(
		read: (
			account: string,
			scale: bigint,
			context: { previous: T | null; signal: AbortSignal }
		) => Promise<T>,
		options: { every?: number } = {}
	) {
		const account = $state<{ shown: string | null }>({ shown: ALICE });
		const value = new Web3Value({
			label: 'read test stake',
			read,
			of: () => (account.shown ? [account.shown, 2n] : null),
			...options
		});
		return {
			value,
			turnTo(next: string | null) {
				account.shown = next;
				flushSync();
			}
		};
	}

	it('calls the reader with what `of` returns, and shows what it read', async () => {
		const read = vi.fn(async (account: string, scale: bigint) => `${account}×${scale}`);
		const { value, turnTo } = forAccount(read);
		shown(value);
		await tick();

		expect(read).toHaveBeenCalledTimes(1);
		expect(read.mock.calls[0]!.slice(0, 2)).toEqual([ALICE, 2n]);
		expect(value.current).toBe(`${ALICE}×2`);

		turnTo(BOB);
		expect(value.current).toBe(null);
		await tick();
		expect(value.current).toBe(`${BOB}×2`);
	});

	// After its own arguments a reader is handed what a value alone can give
	// it: a reader that wants neither declares no such parameter
	it('hands the reader the value it read last for the same arguments, null before the first', async () => {
		const handed: (bigint | null)[] = [];
		let staked = 5n;
		const { value, turnTo } = forAccount(
			async (
				_account: string,
				_scale: bigint,
				context: { previous: bigint | null; signal: AbortSignal }
			) => {
				handed.push(context.previous);
				return staked;
			}
		);
		shown(value);
		await tick();

		staked = 6n;
		await tick(BLOCK_TIME_MS);
		// Another account's is never handed
		turnTo(BOB);
		await tick();

		expect(handed).toEqual([null, 5n, null]);
	});

	it('hands the reader a signal, aborted once nothing shows the value', async () => {
		const signals: AbortSignal[] = [];
		const { value } = forAccount(
			(
				_account: string,
				_scale: bigint,
				context: { previous: bigint | null; signal: AbortSignal }
			) => {
				signals.push(context.signal);
				return new Promise<bigint>(() => {});
			}
		);
		shown(value);
		expect(signals[0]!.aborted).toBe(false);

		stops.splice(0).forEach((stop) => stop());
		await tick();

		expect(signals[0]!.aborted).toBe(true);
	});

	it('reads nothing and shows null with nothing to read for', async () => {
		const read = vi.fn(async () => 1n);
		const { value, turnTo } = forAccount(read);
		turnTo(null);
		shown(value);
		await tick();

		expect(read).not.toHaveBeenCalled();
		expect(value.current).toBe(null);
	});

	it('shares one read between two values of the same reader and arguments', async () => {
		const read = vi.fn(async () => 1n);
		const first = forAccount(read);
		const second = forAccount(read);
		shown(first.value);
		shown(second.value);
		await tick();

		expect(read).toHaveBeenCalledTimes(1);
		expect([first.value.current, second.value.current]).toEqual([1n, 1n]);
	});

	it('is the same value for an address in another case', async () => {
		const read = vi.fn(async () => 1n);
		const first = forAccount(read);
		const second = forAccount(read);
		second.turnTo(ALICE.toLowerCase());
		shown(first.value);
		shown(second.value);
		await tick();

		expect(read).toHaveBeenCalledTimes(1);
	});

	it('keeps the values of two readers apart, whatever they are called with', async () => {
		const stake = forAccount(vi.fn(async () => 'stake'));
		const rewards = forAccount(vi.fn(async () => 'rewards'));
		shown(stake.value);
		shown(rewards.value);
		await tick();

		expect([stake.value.current, rewards.value.current]).toEqual(['stake', 'rewards']);
	});

	it('is read again once a block while shown, with no period named', async () => {
		const read = vi.fn(async () => 1n);
		const { value } = forAccount(read);
		shown(value);
		await tick();

		await tick(BLOCK_TIME_MS - 1);
		expect(read).toHaveBeenCalledTimes(1);
		await tick(1);
		expect(read).toHaveBeenCalledTimes(2);
	});

	it('is read at a period of its own, for a reader too heavy for every block', async () => {
		const read = vi.fn(async () => 1n);
		const { value } = forAccount(read, { every: SLOW_REFRESH_MS });
		shown(value);
		await tick();

		await tick(SLOW_REFRESH_MS - 1);
		expect(read).toHaveBeenCalledTimes(1);
		await tick(1);
		expect(read).toHaveBeenCalledTimes(2);
	});

	it('is read again after a transaction, whatever it changed', async () => {
		const read = vi.fn(async () => 1n);
		const { value } = forAccount(read);
		shown(value);
		await tick();

		await invalidate(['earn']);
		expect(read).toHaveBeenCalledTimes(2);
		await invalidate(['stake', 'balances']);
		expect(read).toHaveBeenCalledTimes(3);
	});

	// `quotes` is a step's terms reverting, and no transaction
	it('is not read again when a quote-bound step reverts', async () => {
		const read = vi.fn(async () => 1n);
		const { value } = forAccount(read);
		shown(value);
		await tick();

		await invalidate(['quotes']);

		expect(read).toHaveBeenCalledTimes(1);
	});

	// Two readers that make the same call, each behind a value: the page that
	// shows both shows one answer, from one request a block
	it('shows two readers of one call the same answer, block after block', async () => {
		let staked = 5n;
		const send = vi.fn(async () => [{ status: 'success' as const, result: staked }]);
		const call = (account: string) =>
			shareCalls<bigint>([['call', 'governance', 'userStates', [account]]], send)[0]!;
		const stake = forAccount(async (account) => ({ staked: await call(account) }));
		const withVotes = forAccount(async (account) => ({ staked: await call(account), votes: [] }));
		shown(stake.value);
		shown(withVotes.value);
		await tick();

		expect(send).toHaveBeenCalledTimes(1);

		staked = 6n;
		await tick(BLOCK_TIME_MS);

		expect(send).toHaveBeenCalledTimes(2);
		expect(stake.value.current?.staked).toBe(6n);
		expect(withVotes.value.current?.staked).toBe(6n);
	});

	// An alert's Retry: not answered by what a call was answered with a moment ago
	it('asks the chain anew on a refresh', async () => {
		let staked = 5n;
		const send = vi.fn(async () => [{ status: 'success' as const, result: staked }]);
		const { value } = forAccount(
			(account) => shareCalls<bigint>([['call', 'governance', 'userStates', [account]]], send)[0]!
		);
		shown(value);
		await tick();

		staked = 6n;
		value.refresh();
		await tick();

		expect(send).toHaveBeenCalledTimes(2);
		expect(value.current).toBe(6n);
	});

	// What a form acts on as it is submitted (the close form's latest debt)
	it('asks the chain anew for the value as it is now', async () => {
		let staked = 5n;
		const send = vi.fn(async () => [{ status: 'success' as const, result: staked }]);
		const { value } = forAccount(
			(account) => shareCalls<bigint>([['call', 'governance', 'userStates', [account]]], send)[0]!
		);
		shown(value);
		await tick();

		staked = 6n;

		expect(await value.freshValue()).toBe(6n);
		expect(send).toHaveBeenCalledTimes(2);
	});

	it('takes only what the reader is called with', () => {
		const read = async (account: string, scale: bigint) => `${account}×${scale}`;
		new Web3Value({
			label: 'read test stake',
			read,
			// @ts-expect-error a reader of an account and a scale is not called with a number
			of: () => [5]
		});
	});
});

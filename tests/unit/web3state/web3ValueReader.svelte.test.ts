import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { flushSync } from 'svelte';
import { drop, invalidate, Web3Value, type ReaderContext } from '#lib/web3state/index.js';
import { shareCalls } from '#lib/web3state/calls.js';
import { blockTimeOf, config } from '#lib/web3state/config.js';
import { emptyCache, show } from '#lib/web3state/testing.svelte.js';

// The timings the layer was told (tests/setup.ts)
const BLOCK_TIME_MS = blockTimeOf(1);
const { retryDelay } = config;
// A period slower than the block's
const SLOW_REFRESH_MS = 5 * BLOCK_TIME_MS;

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

	// The account is a $state `of` reads, as a state object's reads the wallet
	function forAccount<T>(
		read: (account: string, scale: bigint) => Promise<T>,
		options: { every?: number; invalidatedBy?: 'legacy' | readonly ('loans' | 'stake')[] } = {}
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

		// With its arguments and nothing else, as a flow calls it
		expect(read).toHaveBeenCalledExactlyOnceWith(ALICE, 2n);
		expect(value.current).toBe(`${ALICE}×2`);

		turnTo(BOB);
		expect(value.current).toBe(null);
		await tick();
		expect(value.current).toBe(`${BOB}×2`);
	});

	it('is not made with no reader: the type refuses it, and one made past the type says so when read', () => {
		// @ts-expect-error neither `read` nor `readWith`
		const value = new Web3Value<bigint>({ label: 'read test stake', of: () => [] });

		expect(() => value.current).toThrow('Failed to read test stake: no reader to read it with');
	});

	// A reader that wants what only its value can hand it is given as
	// `readWith`, and takes it first
	function withContext<T>(readWith: (context: ReaderContext<T>, account: string) => Promise<T>) {
		const account = $state<{ shown: string }>({ shown: ALICE });
		const value = new Web3Value({ label: 'read test stake', readWith, of: () => [account.shown] });
		return {
			value,
			turnTo(next: string) {
				account.shown = next;
				flushSync();
			}
		};
	}

	it('hands a reader the value it read last for the same arguments, null before the first', async () => {
		const handed: [bigint | null, string][] = [];
		let staked = 5n;
		const { value, turnTo } = withContext<bigint>(async ({ previous }, account) => {
			handed.push([previous, account]);
			return staked;
		});
		shown(value);
		await tick();

		staked = 6n;
		await tick(BLOCK_TIME_MS);
		// Another account's is never handed
		turnTo(BOB);
		await tick();

		expect(handed).toEqual([
			[null, ALICE],
			[5n, ALICE],
			[null, BOB]
		]);
	});

	it('hands a reader a signal, aborted once nothing shows the value', async () => {
		const signals: AbortSignal[] = [];
		const { value } = withContext<bigint>(({ signal }) => {
			signals.push(signal);
			return new Promise<bigint>(() => {});
		});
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

	// A read too heavy or too costly for each block (the Legacy positions,
	// the count of waiting transactions)
	it('has no period with every: Infinity, and is read as it comes to be shown, after a transaction and after a failure', async () => {
		const read = vi.fn(async () => 1n);
		const { value } = forAccount(read, { every: Infinity });
		shown(value);
		await tick();

		await tick(3 * BLOCK_TIME_MS);
		expect(read).toHaveBeenCalledTimes(1);

		await invalidate(['earn']);
		expect(read).toHaveBeenCalledTimes(2);

		// A visit back reads it, however young what is held
		stops.splice(0).forEach((stop) => stop());
		await tick();
		shown(value);
		await tick();
		expect(read).toHaveBeenCalledTimes(3);

		// And a failure is read again by itself, on the retry's schedule
		read.mockRejectedValueOnce(new Error('down'));
		const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
		value.refresh();
		await tick();
		expect(value.error?.message).toBe('down');
		await tick(retryDelay(1));
		expect(read).toHaveBeenCalledTimes(5);
		expect(value.error).toBe(null);
		logged.mockRestore();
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

	// A transaction sent from elsewhere landed, and nobody knows what it changed
	it('is read again when what changed is not known', async () => {
		const read = vi.fn(async () => 1n);
		const { value } = forAccount(read);
		shown(value);
		await tick();

		await invalidate();

		expect(read).toHaveBeenCalledTimes(2);
	});

	// Terms dropped are no transaction: only what named them is dropped
	it('is not read again when terms it never named are dropped', async () => {
		const read = vi.fn(async () => 1n);
		const { value } = forAccount(read);
		shown(value);
		await tick();

		drop(['quotes']);
		await tick();

		expect(read).toHaveBeenCalledTimes(1);
		expect(value.current).toBe(1n);
	});

	// A read too costly to repeat after every transaction (a walk of the
	// chain, a request to the subgraph) names what changes it
	describe('that names the tags that change it', () => {
		it('is read again after a transaction that changes one of them, and after no other', async () => {
			const read = vi.fn(async () => 1n);
			const { value } = forAccount(read, { every: Infinity, invalidatedBy: ['loans', 'stake'] });
			shown(value);
			await tick();

			await invalidate(['earn', 'balances']);
			expect(read).toHaveBeenCalledTimes(1);

			await invalidate(['balances', 'stake']);
			expect(read).toHaveBeenCalledTimes(2);
			await invalidate(['loans']);
			expect(read).toHaveBeenCalledTimes(3);
		});

		it('takes one tag as it takes a list', async () => {
			const read = vi.fn(async () => 1n);
			const { value } = forAccount(read, { every: Infinity, invalidatedBy: 'legacy' });
			shown(value);
			await tick();

			await invalidate(['loans']);
			expect(read).toHaveBeenCalledTimes(1);
			await invalidate(['legacy']);
			expect(read).toHaveBeenCalledTimes(2);
		});

		it('is read again when what changed is not known', async () => {
			const read = vi.fn(async () => 1n);
			const { value } = forAccount(read, { every: Infinity, invalidatedBy: 'legacy' });
			shown(value);
			await tick();

			await invalidate();

			expect(read).toHaveBeenCalledTimes(2);
		});

		// One a transaction landed for while nothing showed it
		it('is read as it comes to be shown after a transaction it did not see, however young', async () => {
			const read = vi.fn(async () => 1n);
			const { value } = forAccount(read, { every: SLOW_REFRESH_MS, invalidatedBy: 'legacy' });
			shown(value);
			await tick();
			stops.splice(0).forEach((stop) => stop());
			await tick();

			await invalidate(['legacy']);
			expect(read).toHaveBeenCalledTimes(1);
			shown(value);
			await tick();

			expect(read).toHaveBeenCalledTimes(2);
		});

		it('is not read as it comes to be shown after a transaction that changes none of them, while it is young', async () => {
			const read = vi.fn(async () => 1n);
			const { value } = forAccount(read, { every: SLOW_REFRESH_MS, invalidatedBy: 'legacy' });
			shown(value);
			await tick();
			stops.splice(0).forEach((stop) => stop());
			await tick();

			await invalidate(['loans', 'stake']);
			shown(value);
			await tick();

			expect(read).toHaveBeenCalledTimes(1);
		});

		it('is read as it comes to be shown after a transaction of which nothing is known', async () => {
			const read = vi.fn(async () => 1n);
			const { value } = forAccount(read, { every: SLOW_REFRESH_MS, invalidatedBy: 'legacy' });
			shown(value);
			await tick();
			stops.splice(0).forEach((stop) => stop());
			await tick();

			await invalidate();
			shown(value);
			await tick();

			expect(read).toHaveBeenCalledTimes(2);
		});

		it('is not read as it comes to be shown after any transaction with an empty list, while it is young', async () => {
			const read = vi.fn(async () => 1n);
			const { value } = forAccount(read, { every: SLOW_REFRESH_MS, invalidatedBy: [] });
			shown(value);
			await tick();
			stops.splice(0).forEach((stop) => stop());
			await tick();

			await invalidate(['loans', 'stake', 'legacy']);
			await invalidate();
			shown(value);
			await tick();

			expect(read).toHaveBeenCalledTimes(1);
		});

		// A walk of the chain in progress is not begun again for a deposit
		it('keeps its read in progress through a transaction that changes none of them, and replaces it after one that does', async () => {
			const reads: PromiseWithResolvers<bigint>[] = [];
			const read = vi.fn(() => {
				const started = Promise.withResolvers<bigint>();
				reads.push(started);
				return started.promise;
			});
			const { value } = forAccount(read, { every: Infinity, invalidatedBy: 'legacy' });
			shown(value);
			await tick();

			await invalidate(['loans']);
			value.refresh();
			await tick();
			expect(read).toHaveBeenCalledTimes(1);

			void invalidate(['legacy']);
			await tick();
			expect(read).toHaveBeenCalledTimes(2);
			reads[0]!.resolve(1n);
			reads[1]!.resolve(2n);
			await tick();
			expect(value.current).toBe(2n);
		});

		// A list of names an API serves: no transaction changes it
		it('is read again after no transaction with an empty list, known or not', async () => {
			const read = vi.fn(async () => 1n);
			const { value } = forAccount(read, { every: Infinity, invalidatedBy: [] });
			shown(value);
			await tick();

			await invalidate(['loans', 'stake', 'legacy']);
			await invalidate();

			expect(read).toHaveBeenCalledTimes(1);
		});

		it('is read again no more once nothing shows it', async () => {
			const read = vi.fn(async () => 1n);
			const { value } = forAccount(read, { every: Infinity, invalidatedBy: 'legacy' });
			shown(value);
			await tick();
			stops.splice(0).forEach((stop) => stop());
			await tick();

			await invalidate(['legacy']);

			expect(read).toHaveBeenCalledTimes(1);
		});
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

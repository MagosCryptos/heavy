import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import {
	blockPassed,
	chainMoved,
	shareCalls,
	sharedRequest,
	type CallOutcome
} from '#lib/web3state/calls.js';
import { drop, invalidate } from '#lib/web3state/invalidation.js';
import { blockTimeOf, config, configure } from '#lib/web3state/config.js';
import { collect } from '../../mocks/collector.js';
import { testClient } from '../../mocks/testClient.js';

// The timings the layer was told (tests/setup.ts)
const BLOCK_TIME_MS = blockTimeOf(1);

const ACCOUNT = '0xAbCdEf0123456789aBcDeF0123456789AbCdEf01';
const GOVERNANCE = '0x00000000000000000000000000000000000000aa';
const STAKE = ['call', GOVERNANCE, 'userStates', [ACCOUNT]];
const VOTES = ['call', GOVERNANCE, 'votes', [ACCOUNT]];

const landed = <T>(result: T): CallOutcome<T> => ({ status: 'success', result });

describe('what the chain answered a call with', () => {
	beforeEach(() => {
		vi.useFakeTimers();
	});

	afterEach(() => {
		chainMoved();
		vi.useRealTimers();
	});

	// One call, asked once and answered with what `answer` holds then
	function asker(answer: { value: bigint }) {
		const send = vi.fn(async () => [landed(answer.value)]);
		return { send, ask: (call = STAKE) => shareCalls<bigint>([call], send)[0]! };
	}

	it('answers the same call made again with what the first one read', async () => {
		const answer = { value: 5n };
		const { send, ask } = asker(answer);

		expect(await ask()).toBe(5n);
		answer.value = 6n;
		expect(await ask()).toBe(5n);
		expect(send).toHaveBeenCalledTimes(1);
	});

	it('joins a request still on its way', async () => {
		let land!: (outcomes: CallOutcome<bigint>[]) => void;
		const send = vi.fn(() => new Promise<CallOutcome<bigint>[]>((resolve) => (land = resolve)));

		const first = shareCalls<bigint>([STAKE], send)[0]!;
		const second = shareCalls<bigint>([STAKE], send)[0]!;
		land([landed(5n)]);

		expect(await Promise.all([first, second])).toEqual([5n, 5n]);
		expect(send).toHaveBeenCalledTimes(1);
	});

	it('is the same call for an address in another case', async () => {
		const { send, ask } = asker({ value: 5n });

		await ask();
		await ask(['call', GOVERNANCE, 'userStates', [ACCOUNT.toLowerCase()]]);

		expect(send).toHaveBeenCalledTimes(1);
	});

	it('sends another call, and the same call of other arguments', async () => {
		const { send, ask } = asker({ value: 5n });

		await ask();
		await ask(VOTES);
		await ask(['call', GOVERNANCE, 'userStates', ['0x00000000000000000000000000000000000000bb']]);

		expect(send).toHaveBeenCalledTimes(3);
	});

	// A block's time is the chain's, as its chain in the config says it: what
	// is kept for 12 s of Ethereum is kept for 2 s of a chain of 2 s blocks
	describe('on a chain whose blocks come every 2 s', () => {
		const told = config.wagmi;
		beforeEach(() =>
			configure({
				wagmi: { chains: [{ id: 1, blockTime: 2_000 }], getClient: () => testClient } as never
			})
		);
		afterEach(() => configure({ wagmi: told }));

		it('asks again a block of that chain later', async () => {
			const answer = { value: 5n };
			const { send, ask } = asker(answer);
			await ask();
			answer.value = 6n;

			await vi.advanceTimersByTimeAsync(1_999);
			expect(await ask()).toBe(5n);
			await vi.advanceTimersByTimeAsync(1);
			expect(await ask()).toBe(6n);
			expect(send).toHaveBeenCalledTimes(2);
		});

		it('asks a source that is behind again for a block of that chain, and no longer', async () => {
			const lacking = new Error('The indexer has not reached the block');
			const send = vi.fn(async () => {
				throw lacking;
			});
			const failed = vi.fn();

			void sharedRequest(['api', 'stats'], send, () => true).catch(failed);
			await vi.advanceTimersByTimeAsync(1_999);
			expect(failed).not.toHaveBeenCalled();
			await vi.advanceTimersByTimeAsync(1);

			expect(failed).toHaveBeenCalledWith(lacking);
			expect(send).toHaveBeenCalledTimes(3);
		});
	});

	it('asks again a block later', async () => {
		const answer = { value: 5n };
		const { send, ask } = asker(answer);
		await ask();
		answer.value = 6n;

		await vi.advanceTimersByTimeAsync(BLOCK_TIME_MS - 1);
		expect(await ask()).toBe(5n);
		await vi.advanceTimersByTimeAsync(1);
		expect(await ask()).toBe(6n);
		expect(send).toHaveBeenCalledTimes(2);
	});

	// A page left open makes its calls again at each block, each time as another
	// call (its key names the block), and nothing asks the chain anew
	describe('and what of it is kept', () => {
		// Each call's answer is an object of its own, held here weakly
		function weakly() {
			const answered = new Map<string, WeakRef<object>>();
			const ask = async (named: string) => {
				await shareCalls([['call', named]], async () => {
					const result = { named };
					answered.set(named, new WeakRef(result));
					return [landed(result)];
				})[0];
			};
			// Collected by and by, as entry.svelte.test.ts waits for it
			const keepsOnly = (...named: string[]) =>
				vi.waitFor(async () => {
					await collect();
					const kept = [...answered].filter(([, answer]) => answer.deref());
					expect(kept.map(([name]) => name).sort()).toEqual(named);
				});
			return { ask, keepsOnly };
		}

		beforeEach(() => {
			vi.useFakeTimers({ toFake: ['Date'] });
		});

		it('is the answers of a block, however many have passed', async () => {
			const { ask, keepsOnly } = weakly();
			for (let block = 1; block <= 20; block++) {
				await ask(`the stake at ${block}`);
				await ask(`the votes at ${block}`);
				vi.advanceTimersByTime(BLOCK_TIME_MS);
			}
			await ask('the stake at 21');

			await keepsOnly('the stake at 21');
		});

		it('is not what was answered a block ago, though a call asked before it has been asked again', async () => {
			const { ask, keepsOnly } = weakly();
			await ask('the stake');
			await ask('the votes');
			vi.advanceTimersByTime(BLOCK_TIME_MS / 2);
			await invalidate(['stake']);
			await ask('the stake');
			vi.advanceTimersByTime(BLOCK_TIME_MS / 2);

			await ask('the price');

			await keepsOnly('the price', 'the stake');
		});
	});

	it('asks again once the chain has moved', async () => {
		const answer = { value: 5n };
		const { send, ask } = asker(answer);
		await ask();
		answer.value = 6n;

		chainMoved();

		expect(await ask()).toBe(6n);
		expect(send).toHaveBeenCalledTimes(2);
	});

	// A Retry asks the chain anew for each value of its alert, in one go: what
	// was asked in the turn is the chain as it is now
	it('answers a call made again in the turn the chain was asked anew in, however many times', async () => {
		const answer = { value: 5n };
		const { send, ask } = asker(answer);

		const first = ask();
		chainMoved();
		const again = ask();
		chainMoved();
		const third = ask();

		expect(await Promise.all([first, again, third])).toEqual([5n, 5n, 5n]);
		expect(send).toHaveBeenCalledTimes(1);
	});

	it('shares a request made in the turn the chain was asked anew in, and sends one from a turn before anew', async () => {
		const send = vi.fn(async () => 'stats');
		const ask = () => sharedRequest(['api', 'stats'], send);

		const first = ask();
		chainMoved();
		await Promise.all([first, ask()]);
		expect(send).toHaveBeenCalledTimes(1);

		chainMoved();
		await ask();
		expect(send).toHaveBeenCalledTimes(2);
	});

	it('keeps, through a block passed, a request made in the same turn, and sends one from a turn before anew', async () => {
		const send = vi.fn(async () => 'stats');
		const ask = () => sharedRequest(['api', 'stats'], send);

		const first = ask();
		blockPassed();
		await Promise.all([first, ask()]);
		expect(send).toHaveBeenCalledTimes(1);

		blockPassed();
		await ask();
		expect(send).toHaveBeenCalledTimes(2);
	});

	// What was asked before a transaction landed can't show what it changed
	it('asks again after a transaction, and joins no request from before it', async () => {
		let landOld!: (outcomes: CallOutcome<bigint>[]) => void;
		const send = vi
			.fn<() => Promise<CallOutcome<bigint>[]>>()
			.mockReturnValueOnce(new Promise((resolve) => (landOld = resolve)))
			.mockResolvedValueOnce([landed(6n)]);
		const before = shareCalls<bigint>([STAKE], send)[0]!;

		await invalidate(['stake']);
		const after = shareCalls<bigint>([STAKE], send)[0]!;
		landOld([landed(5n)]);

		expect(await after).toBe(6n);
		expect(await before).toBe(5n);
		expect(send).toHaveBeenCalledTimes(2);
		// And what answers from then on is the read after it
		expect(await shareCalls<bigint>([STAKE], send)[0]).toBe(6n);
		expect(send).toHaveBeenCalledTimes(2);
	});

	// Terms that no longer hold are not handed back by the call that brought them
	it('asks again after a drop of terms, within the block', async () => {
		const chain = { value: 5n };
		const { send, ask } = asker(chain);
		expect(await ask()).toBe(5n);

		chain.value = 6n;
		drop(['quotes']);

		expect(await ask()).toBe(6n);
		expect(send).toHaveBeenCalledTimes(2);
	});

	it('keeps no failure: the next to make the call sends it again', async () => {
		const send = vi
			.fn<() => Promise<CallOutcome<bigint>[]>>()
			.mockResolvedValueOnce([{ status: 'failure', error: new Error('reverted') }])
			.mockResolvedValueOnce([landed(5n)]);

		await expect(shareCalls<bigint>([STAKE], send)[0]).rejects.toThrow('reverted');
		expect(await shareCalls<bigint>([STAKE], send)[0]).toBe(5n);
		expect(send).toHaveBeenCalledTimes(2);
	});

	it('sends, of a batch, only the calls nothing has answered, and answers each in its place', async () => {
		await shareCalls<bigint>([VOTES], async () => [landed(2n)])[0];
		const send = vi.fn(async (unanswered: number[]) =>
			unanswered.map((index) => landed(BigInt(index * 10)))
		);

		const answers = await Promise.all(shareCalls<bigint>([STAKE, VOTES, ['other']], send));

		expect(send).toHaveBeenCalledTimes(1);
		expect(send).toHaveBeenCalledWith([0, 2]);
		expect(answers).toEqual([0n, 2n, 20n]);
	});

	it('sends a call made twice in one batch once', async () => {
		const send = vi.fn(async (unanswered: number[]) => unanswered.map(() => landed(5n)));

		const answers = await Promise.all(shareCalls<bigint>([STAKE, STAKE], send));

		expect(send).toHaveBeenCalledWith([0]);
		expect(answers).toEqual([5n, 5n]);
	});

	it('fails each call of a batch on its own', async () => {
		const send = async (): Promise<CallOutcome<bigint>[]> => [
			landed(5n),
			{ status: 'failure', error: new Error('reverted') }
		];

		const [stake, votes] = shareCalls<bigint>([STAKE, VOTES], send);

		expect(await stake).toBe(5n);
		await expect(votes).rejects.toThrow('reverted');
	});

	it('fails every call of a batch that could not be sent, with what it threw', async () => {
		const down = new Error('rpc down');
		const send = vi.fn().mockRejectedValue(down);

		const [stake, votes] = shareCalls<bigint>([STAKE, VOTES], send);

		await expect(stake).rejects.toBe(down);
		await expect(votes).rejects.toBe(down);
	});

	it('fails a call its batch brought no answer for', async () => {
		const [stake, votes] = shareCalls<bigint>([STAKE, VOTES], async () => [landed(5n)]);

		expect(await stake).toBe(5n);
		await expect(votes).rejects.toMatchObject({
			name: 'Web3ReadError',
			reason: 'unanswered',
			message: 'The call was not answered'
		});
	});
});

describe('the block beat', () => {
	afterEach(() => {
		chainMoved();
		vi.doUnmock('#lib/web3state/poll.js');
		vi.resetModules();
	});

	// A beat comes a block after the last, give or take a timer: an answer
	// read on the last one must not answer this one's reads
	it('asks the chain anew for what each tick reads', async () => {
		vi.resetModules();
		let beat!: () => void;
		vi.doMock('#lib/web3state/poll.js', () => ({
			poll: (tick: () => void) => {
				beat = tick;
				return () => {};
			}
		}));
		const { everyBlock } = await import('#lib/web3state/blockClock.js');
		const calls = await import('#lib/web3state/calls.js');
		const send = vi.fn(async () => [landed(5n)]);
		const read = () => calls.shareCalls<bigint>([STAKE], send)[0]!;
		const stop = everyBlock(() => void read());

		await read();
		beat();

		// The beat asks for the head first, which nothing here answers
		await vi.waitFor(() => expect(send).toHaveBeenCalledTimes(2));
		stop();
	});
});

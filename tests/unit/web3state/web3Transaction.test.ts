import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import type { Config } from '@wagmi/core';
import type { Deferral } from '#lib/web3state/mining.js';
import type { WalletAnswer } from '#lib/web3state/write.js';

/**
 * One transaction seen through: asked of the wallet once, waited for, never
 * sent a second time while the first can still land, and tied back to the
 * reads by the layer itself (the chain as it is now before the send, the
 * reads that follow its mining).
 */

const HASH = ('0x' + '1'.repeat(64)) as `0x${string}`;
const SECOND = ('0x' + '2'.repeat(64)) as `0x${string}`;
const ID = ('0x' + 'a'.repeat(64)) as `0x${string}`;
const SENDER = '0x00000000000000000000000000000000000a11ce' as const;
// The chain's client, which the wait for a receipt is made through
const CLIENT = { id: 'client' };
const wagmi = { id: 'config', chains: [], getClient: () => CLIENT } as unknown as Config;

let waitForTransactionReceipt: ReturnType<typeof vi.fn>;
let getTransactionReceipt: ReturnType<typeof vi.fn>;
let getBlockNumber: ReturnType<typeof vi.fn>;

/** A promise settled by hand */
function held<T>() {
	let resolve!: (value: T) => void;
	let reject!: (thrown: unknown) => void;
	const promise = new Promise<T>((yes, no) => {
		resolve = yes;
		reject = no;
	});
	return { promise, resolve, reject };
}

async function load() {
	// The layer loaded anew, and told the config it reaches the chain through
	(await import('#lib/web3state/config.js')).configure({ wagmi });
	const { Web3Transaction } = await import('#lib/web3state/web3Transaction.svelte.js');
	const { onInvalidate } = await import('#lib/web3state/invalidation.js');
	// What a value that names `loans` registers, one that names another tag, and one that names none
	const loans = vi.fn();
	const earn = vi.fn();
	const any = vi.fn();
	onInvalidate('loans', loans);
	onInvalidate('earn', earn);
	onInvalidate(undefined, any);
	const make = (
		// `send` stands in for the wallet, so it answers with a bare hash
		options: Partial<Omit<ConstructorParameters<typeof Web3Transaction>[0], 'send'>> & {
			send: () => Promise<`0x${string}`>;
		}
	) =>
		new Web3Transaction({
			invalidates: ['loans'],
			...options,
			send: options.send as () => Promise<WalletAnswer>
		});
	const { noncesOf } = await import('#lib/web3state/nonces.js');
	// The transactions of `account` noted as mined, for the next count of those waiting
	const noted = (account: `0x${string}` = SENDER) => noncesOf(account).unread;
	return { make, loans, earn, any, noted };
}

beforeEach(() => {
	vi.resetModules();
	waitForTransactionReceipt = vi.fn().mockResolvedValue({ status: 'success' });
	// Not found: nothing is mined that the test did not say was
	getTransactionReceipt = vi.fn().mockRejectedValue(new Error('receipt not found'));
	getBlockNumber = vi.fn().mockResolvedValue(0n);
	vi.doMock('viem/actions', async (importOriginal) => ({
		...(await importOriginal<typeof import('viem/actions')>()),
		waitForTransactionReceipt,
		getTransactionReceipt,
		getBlockNumber
	}));
});

afterEach(() => {
	vi.useRealTimers();
});

describe('a transaction that is sent and mined', () => {
	it('asks the wallet once, waits for the hash it answered with, and is done', async () => {
		const { make } = await load();
		const send = vi.fn().mockResolvedValue(HASH);
		const transaction = make({ send });

		await expect(transaction.run()).resolves.toBe('done');

		expect(send).toHaveBeenCalledTimes(1);
		expect(waitForTransactionReceipt).toHaveBeenCalledWith(
			CLIENT,
			expect.objectContaining({ hash: HASH })
		);
		expect(transaction.status).toBe('success');
		expect(transaction.hash).toBe(HASH);
		expect(transaction.error).toBeNull();
	});

	it('is pending while the wallet is asked and confirming until it is mined', async () => {
		const { make } = await load();
		const asked = held<`0x${string}`>();
		const receipt = held<{ status: string }>();
		waitForTransactionReceipt.mockReturnValue(receipt.promise);
		const transaction = make({ send: () => asked.promise });
		expect(transaction.status).toBe('idle');

		const run = transaction.run();
		await vi.waitFor(() => expect(transaction.status).toBe('pending'));
		expect(transaction.hash).toBeNull();

		asked.resolve(HASH);
		await vi.waitFor(() => expect(transaction.status).toBe('confirming'));
		expect(transaction.hash).toBe(HASH);

		receipt.resolve({ status: 'success' });
		await run;
		expect(transaction.status).toBe('success');
	});

	it('has what it names read again, and every value that names nothing', async () => {
		const { make, loans, earn, any } = await load();

		await make({ send: async () => HASH }).run();

		expect(loans).toHaveBeenCalledTimes(1);
		expect(earn).not.toHaveBeenCalled();
		expect(any).toHaveBeenCalledTimes(1);
	});

	it('has nothing read again before it is mined', async () => {
		const { make, loans, any } = await load();
		const receipt = held<{ status: string }>();
		waitForTransactionReceipt.mockReturnValue(receipt.promise);

		const run = make({ send: async () => HASH }).run();
		await vi.waitFor(() => expect(waitForTransactionReceipt).toHaveBeenCalled());
		expect(loans).not.toHaveBeenCalled();
		expect(any).not.toHaveBeenCalled();

		receipt.resolve({ status: 'success' });
		await run;
		expect(loans).toHaveBeenCalledTimes(1);
	});

	it('names no tag for one that changes none: only what names nothing is read again', async () => {
		const { make, loans, any } = await load();

		await make({ send: async () => HASH, invalidates: [] }).run();

		expect(loans).not.toHaveBeenCalled();
		expect(any).toHaveBeenCalledTimes(1);
	});

	it('settles `refreshed` once the reads that followed have', async () => {
		const { make, loans } = await load();
		const read = held<void>();
		loans.mockReturnValue(read.promise);
		const transaction = make({ send: async () => HASH });
		const refreshed = vi.fn();

		await transaction.run();
		void transaction.refreshed.then(refreshed);
		await new Promise((resolve) => setTimeout(resolve, 0));
		expect(refreshed).not.toHaveBeenCalled();

		read.resolve();
		await transaction.refreshed;
		expect(refreshed).toHaveBeenCalled();
	});

	it('fails as unanswered when the wallet hands back no transaction', async () => {
		const { make } = await load();

		await expect(make({ send: async () => null as never }).run()).rejects.toMatchObject({
			reason: 'unanswered'
		});
	});

	// A node a block behind must not count it as still waiting
	it('notes its sender’s nonce as spent', async () => {
		const { make, noted } = await load();
		waitForTransactionReceipt.mockResolvedValue({
			status: 'success',
			from: SENDER,
			transactionHash: HASH
		});

		await make({ send: async () => HASH }).run();

		expect(noted()).toEqual([HASH]);
	});

	// A page read a call earlier in the block; the send must not be built on that answer
	it('sends on the chain as it is now', async () => {
		const { make } = await load();
		const { sharedRequest } = await import('#lib/web3state/calls.js');
		const ask = vi.fn().mockResolvedValue('answer');
		await sharedRequest(['allowance'], ask);

		await make({
			send: async () => {
				await sharedRequest(['allowance'], ask);
				return HASH;
			}
		}).run();

		expect(ask).toHaveBeenCalledTimes(2);
	});
});

describe('a transaction that fails', () => {
	it('rejects with what the wallet threw, holds it, and has nothing read again', async () => {
		const { make, any } = await load();
		const refused = new Error('user rejected');
		const transaction = make({ send: vi.fn().mockRejectedValue(refused) });

		await expect(transaction.run()).rejects.toBe(refused);

		expect(transaction.status).toBe('error');
		expect(transaction.error).toBe(refused);
		expect(transaction.hash).toBeNull();
		expect(transaction.unmined).toBe(false);
		expect(any).not.toHaveBeenCalled();
	});

	it('is sent again by the next run, which clears the failure', async () => {
		const { make } = await load();
		const send = vi.fn().mockRejectedValueOnce(new Error('user rejected')).mockResolvedValue(HASH);
		const transaction = make({ send });
		await transaction.run().catch(() => {});

		await expect(transaction.run()).resolves.toBe('done');

		expect(send).toHaveBeenCalledTimes(2);
		expect(transaction.error).toBeNull();
		expect(transaction.status).toBe('success');
	});

	// Mined either way, gas was spent: the account's ETH is read again, and
	// nothing it names, which it did not change
	it('has reverted when its receipt says so, with only what names nothing read again', async () => {
		const { make, loans, any, noted } = await load();
		waitForTransactionReceipt.mockResolvedValue({
			status: 'reverted',
			from: SENDER,
			transactionHash: HASH
		});
		const transaction = make({ send: async () => HASH });

		await expect(transaction.run()).rejects.toMatchObject({ reason: 'reverted' });

		expect(transaction.status).toBe('error');
		expect(transaction.unmined).toBe(false);
		expect(loans).not.toHaveBeenCalled();
		expect(any).toHaveBeenCalledTimes(1);
		// Its nonce is spent all the same
		expect(noted()).toEqual([HASH]);
	});

	it('sends anew after a revert, which can never do the work', async () => {
		const { make } = await load();
		waitForTransactionReceipt.mockResolvedValueOnce({ status: 'reverted' });
		const send = vi.fn().mockResolvedValueOnce(HASH).mockResolvedValueOnce(SECOND);
		const transaction = make({ send });
		await transaction.run().catch(() => {});
		getTransactionReceipt.mockResolvedValueOnce({ status: 'reverted' });

		await expect(transaction.run()).resolves.toBe('done');

		expect(send).toHaveBeenCalledTimes(2);
		expect(transaction.hash).toBe(SECOND);
	});
});

describe('a transaction whose receipt could not be waited for', () => {
	async function lostTrack() {
		const loaded = await load();
		waitForTransactionReceipt.mockRejectedValueOnce(new Error('timeout'));
		const send = vi.fn().mockResolvedValue(HASH);
		const transaction = loaded.make({ send });
		await expect(transaction.run()).rejects.toMatchObject({ reason: 'unconfirmed' });
		return { ...loaded, send, transaction };
	}

	it('may still be mined, and keeps its hash', async () => {
		const { transaction, loans } = await lostTrack();

		expect(transaction.status).toBe('error');
		expect(transaction.unmined).toBe(true);
		expect(transaction.hash).toBe(HASH);
		expect(loans).not.toHaveBeenCalled();
	});

	// Sending again while the first is on its way would spend twice once it mines
	it('is waited for by the next run, never sent again', async () => {
		const { transaction, send } = await lostTrack();

		await expect(transaction.run()).resolves.toBe('done');

		expect(send).toHaveBeenCalledTimes(1);
		expect(waitForTransactionReceipt).toHaveBeenCalledTimes(2);
		expect(transaction.unmined).toBe(false);
		expect(transaction.status).toBe('success');
	});

	// It looked as if it had not begun while the chain was asked what became of it
	it('is on its way again from the moment it is run again', async () => {
		const { transaction } = await lostTrack();
		const answer = held<never>();
		getTransactionReceipt.mockReturnValueOnce(answer.promise);

		const again = transaction.run();
		expect(transaction.status).toBe('confirming');

		answer.reject(new Error('receipt not found'));
		await expect(again).resolves.toBe('done');
	});

	it('is done at the next run when it was mined meanwhile, with its reads following then', async () => {
		const { transaction, send, loans } = await lostTrack();
		getTransactionReceipt.mockResolvedValueOnce({ status: 'success' });

		await expect(transaction.run()).resolves.toBe('done');

		expect(send).toHaveBeenCalledTimes(1);
		// Not waited for again: the chain already holds it
		expect(waitForTransactionReceipt).toHaveBeenCalledTimes(1);
		expect(loans).toHaveBeenCalledTimes(1);
		expect(transaction.status).toBe('success');
	});
});

describe('a transaction replaced in the wallet', () => {
	const replacedBy = (reason: string) =>
		waitForTransactionReceipt.mockImplementationOnce(async (_config, { onReplaced }) => {
			onReplaced({ reason, transaction: { hash: SECOND } });
			return { status: 'success' };
		});

	it('is followed through a repricing', async () => {
		const { make } = await load();
		replacedBy('repriced');
		const transaction = make({ send: async () => HASH });

		await expect(transaction.run()).resolves.toBe('done');

		expect(transaction.hash).toBe(SECOND);
	});

	// The cancellation mined successfully, and is not this transaction's work
	it('has failed when it was cancelled, and is sent anew by the next run', async () => {
		const { make } = await load();
		replacedBy('cancelled');
		const send = vi.fn().mockResolvedValue(HASH);
		const transaction = make({ send });

		await expect(transaction.run()).rejects.toMatchObject({ reason: 'cancelled' });
		expect(transaction.hash).toBeNull();
		expect(transaction.status).toBe('error');

		await expect(transaction.run()).resolves.toBe('done');
		expect(send).toHaveBeenCalledTimes(2);
	});
});

describe('a transaction stopped', () => {
	it('keeps the hash of what the wallet sent after the stop, and has the reads follow its mining', async () => {
		const { make, loans } = await load();
		const asked = held<`0x${string}`>();
		const receipt = held<{ status: string }>();
		waitForTransactionReceipt.mockReturnValue(receipt.promise);
		const send = vi.fn().mockReturnValue(asked.promise);
		const transaction = make({ send });

		const run = transaction.run();
		await vi.waitFor(() => expect(send).toHaveBeenCalled());
		transaction.stop();
		asked.resolve(HASH);

		await expect(run).resolves.toBe('stopped');
		// It is on its way to the chain: forgotten, it would be sent a second time
		expect(transaction.hash).toBe(HASH);
		expect(transaction.status).toBe('confirming');
		expect(loans).not.toHaveBeenCalled();

		// Stopping ended the run, not the transaction
		receipt.resolve({ status: 'success' });
		await vi.waitFor(() => expect(loans).toHaveBeenCalledTimes(1));
	});

	it('stays failed, with a transaction that may still be mined, when the wallet answers after it was stopped for a reason, and has done its work once that is mined', async () => {
		const { make, loans } = await load();
		const asked = held<`0x${string}`>();
		const receipt = held<{ status: string }>();
		waitForTransactionReceipt.mockReturnValue(receipt.promise);
		const send = vi.fn().mockReturnValue(asked.promise);
		const transaction = make({ send });
		const reason = new Error('Account changed');

		const run = transaction.run();
		await vi.waitFor(() => expect(send).toHaveBeenCalled());
		transaction.stop(reason);
		asked.resolve(HASH);
		await run;

		expect(transaction.hash).toBe(HASH);
		expect(transaction.status).toBe('error');
		expect(transaction.error).toBe(reason);
		expect(transaction.unmined).toBe(true);

		receipt.resolve({ status: 'success' });
		await vi.waitFor(() => expect(loans).toHaveBeenCalledTimes(1));
		expect(transaction.unmined).toBe(false);
		expect(transaction.status).toBe('success');
		expect(transaction.error).toBeNull();
	});

	// Whoever shows it said it may still be mined: what became of it is shown then
	it.each([
		['succeeds', { status: 'success' }, null, { status: 'success', hash: HASH }],
		['reverts', { status: 'reverted' }, null, { status: 'error', hash: HASH }],
		['is repriced', { status: 'success' }, 'repriced', { status: 'success', hash: SECOND }],
		['is cancelled', { status: 'success' }, 'cancelled', { status: 'error', hash: null }]
	])(
		'is what became of it when it %s after it was stopped for a reason',
		async (_fate, receipt, replaced, ends) => {
			const { make } = await load();
			const mined = held<object>();
			waitForTransactionReceipt.mockImplementation(async (_client, { onReplaced }) => {
				const landed = await mined.promise;
				if (replaced) onReplaced({ reason: replaced, transaction: { hash: SECOND } });
				return landed;
			});
			const transaction = make({ send: async () => HASH });
			void transaction.run();
			await vi.waitFor(() => expect(waitForTransactionReceipt).toHaveBeenCalled());
			transaction.stop(new Error('Account changed'));
			expect([transaction.status, transaction.unmined]).toEqual(['error', true]);

			mined.resolve(receipt);

			await vi.waitFor(() => expect(transaction.unmined).toBe(false));
			const { status, hash } = transaction;
			expect({ status, hash }).toEqual(ends);
		}
	);

	it('has the reads follow once, when it is run again before what the wallet sent after the stop is mined', async () => {
		const { make, loans } = await load();
		const asked = held<`0x${string}`>();
		const receipt = held<{ status: string }>();
		waitForTransactionReceipt.mockReturnValue(receipt.promise);
		const send = vi.fn().mockReturnValue(asked.promise);
		const transaction = make({ send });

		const first = transaction.run();
		await vi.waitFor(() => expect(send).toHaveBeenCalled());
		transaction.stop(new Error('Account changed'));
		asked.resolve(HASH);
		await first;
		const again = transaction.run();
		// It has asked the chain for the receipt, found none, and waits
		await vi.waitFor(() => expect(getTransactionReceipt).toHaveBeenCalledTimes(1));
		await new Promise((resolve) => setTimeout(resolve, 0));
		receipt.resolve({ status: 'success' });

		await expect(again).resolves.toBe('done');
		expect(send).toHaveBeenCalledTimes(1);
		// One wait for the one transaction, whoever waits for it
		expect(waitForTransactionReceipt).toHaveBeenCalledTimes(1);
		expect(loans).toHaveBeenCalledTimes(1);
	});

	it('sends anew on the next run when what the wallet sent after the stop was cancelled there', async () => {
		const { make } = await load();
		const asked = held<`0x${string}`>();
		waitForTransactionReceipt.mockImplementationOnce(
			async (_config: unknown, { onReplaced }: { onReplaced: (r: unknown) => void }) => {
				onReplaced({ reason: 'cancelled', transaction: { hash: SECOND } });
				return { status: 'success' };
			}
		);
		const send = vi.fn().mockReturnValueOnce(asked.promise).mockResolvedValue(SECOND);
		const transaction = make({ send });

		const first = transaction.run();
		await vi.waitFor(() => expect(send).toHaveBeenCalled());
		transaction.stop(new Error('Account changed'));
		asked.resolve(HASH);
		await first;
		await vi.waitFor(() => expect(transaction.hash).toBeNull());

		await expect(transaction.run()).resolves.toBe('done');
		expect(send).toHaveBeenCalledTimes(2);
		expect(transaction.hash).toBe(SECOND);
	});

	it('does not send what a later run has to: a run replaced before the wallet answered', async () => {
		const { make } = await load();
		const refused = held<`0x${string}`>();
		const send = vi.fn().mockReturnValueOnce(refused.promise).mockResolvedValue(HASH);
		const transaction = make({ send });

		const first = transaction.run();
		await vi.waitFor(() => expect(send).toHaveBeenCalledTimes(1));
		transaction.stop();
		refused.reject(new Error('user rejected'));

		// Stopped, so its failure is nobody's
		await expect(first).resolves.toBe('stopped');
		expect(transaction.status).toBe('pending');
		expect(transaction.error).toBeNull();
	});

	// Two runs of one transaction wait for it once, and only the later one
	// says how it ended
	it('is stopped by another run of it, which waits for the same transaction with it', async () => {
		const { make, loans } = await load();
		const receipt = held<{ status: string }>();
		waitForTransactionReceipt.mockReturnValue(receipt.promise);
		const send = vi.fn().mockResolvedValue(HASH);
		const transaction = make({ send });

		const earlier = transaction.run();
		await vi.waitFor(() => expect(waitForTransactionReceipt).toHaveBeenCalledTimes(1));
		const later = transaction.run();
		// It has asked the chain for the receipt, found none, and waits
		await vi.waitFor(() => expect(getTransactionReceipt).toHaveBeenCalledTimes(1));
		await new Promise((resolve) => setTimeout(resolve, 0));
		receipt.resolve({ status: 'success' });

		await expect(earlier).resolves.toBe('stopped');
		await expect(later).resolves.toBe('done');
		expect(transaction.status).toBe('success');
		expect(send).toHaveBeenCalledTimes(1);
		expect(waitForTransactionReceipt).toHaveBeenCalledTimes(1);
		// The reads follow the transaction once, not once for each run
		expect(loans).toHaveBeenCalledTimes(1);
	});

	// The wait held is the one for the transaction held: an earlier one that
	// ends later does not take it away
	it('waits once for the transaction sent anew, though the wait for the one before ends after', async () => {
		const { make } = await load();
		const first = held<{ status: string; transactionHash: string }>();
		const second = held<{ status: string; transactionHash: string }>();
		waitForTransactionReceipt
			.mockReturnValueOnce(first.promise)
			.mockReturnValueOnce(second.promise);
		const send = vi.fn().mockResolvedValueOnce(HASH).mockResolvedValue(SECOND);
		const transaction = make({ send });
		const reverted = { status: 'reverted', logs: [], transactionHash: HASH };

		const earlier = transaction.run();
		await vi.waitFor(() => expect(waitForTransactionReceipt).toHaveBeenCalledTimes(1));
		// A later run finds it mined and reverted, and sends anew
		getTransactionReceipt.mockResolvedValueOnce(reverted);
		const anew = transaction.run();
		await vi.waitFor(() => expect(waitForTransactionReceipt).toHaveBeenCalledTimes(2));
		expect(transaction.hash).toBe(SECOND);
		// Only now does the wait for the first one end
		first.resolve(reverted);
		await expect(earlier).resolves.toBe('stopped');

		const again = transaction.run();
		await vi.waitFor(() => expect(getTransactionReceipt).toHaveBeenCalledTimes(2));
		await new Promise((resolve) => setTimeout(resolve, 0));
		second.resolve({ status: 'success', transactionHash: SECOND });

		await expect(anew).resolves.toBe('stopped');
		await expect(again).resolves.toBe('done');
		expect(waitForTransactionReceipt).toHaveBeenCalledTimes(2);
		expect(send).toHaveBeenCalledTimes(2);
	});

	// Stopping ends the watch, not the transaction
	it('still has its reads follow when it is mined after the stop', async () => {
		const { make, loans, noted } = await load();
		const receipt = held<{ status: string; from: string; transactionHash: string }>();
		waitForTransactionReceipt.mockReturnValue(receipt.promise);
		const transaction = make({ send: async () => HASH });

		const run = transaction.run();
		await vi.waitFor(() => expect(waitForTransactionReceipt).toHaveBeenCalled());
		transaction.stop();
		receipt.resolve({ status: 'success', from: SENDER, transactionHash: HASH });

		await expect(run).resolves.toBe('stopped');
		expect(loans).toHaveBeenCalledTimes(1);
		expect(transaction.status).toBe('confirming');
		// Told only to a run that followed it, the note was missed here until
		// 2026-12-20, and a node behind had the next flow held
		expect(noted()).toEqual([HASH]);
	});

	it('has failed with what it was stopped for, and may still be mined when it was sent', async () => {
		const { make } = await load();
		waitForTransactionReceipt.mockReturnValue(new Promise(() => {}));
		const transaction = make({ send: async () => HASH });
		const reason = new Error('Account changed');

		void transaction.run();
		await vi.waitFor(() => expect(transaction.status).toBe('confirming'));
		transaction.stop(reason);

		expect(transaction.status).toBe('error');
		expect(transaction.error).toBe(reason);
		expect(transaction.unmined).toBe(true);
	});

	it('asks the wallet for nothing when it is stopped before it was asked', async () => {
		const { make } = await load();
		const send = vi.fn().mockResolvedValue(HASH);
		const transaction = make({ send });

		const run = transaction.run();
		transaction.stop();

		await expect(run).resolves.toBe('stopped');
		expect(send).not.toHaveBeenCalled();
	});

	it('is not unmined when it was stopped before the wallet answered', async () => {
		const { make } = await load();
		const transaction = make({ send: () => new Promise(() => {}) });

		void transaction.run();
		await vi.waitFor(() => expect(transaction.status).toBe('pending'));
		transaction.stop(new Error('Account changed'));

		expect(transaction.status).toBe('error');
		expect(transaction.unmined).toBe(false);
	});
});

describe('a transaction run again while the wallet is still asked', () => {
	// A second ask while the first prompt is open would be a second transaction
	it('waits for the answer to the first ask, and follows what it sent', async () => {
		const { make } = await load();
		const asked = held<`0x${string}`>();
		const send = vi.fn().mockReturnValueOnce(asked.promise).mockResolvedValue(SECOND);
		const transaction = make({ send });

		const first = transaction.run();
		await vi.waitFor(() => expect(send).toHaveBeenCalledTimes(1));
		transaction.stop(new Error('Account changed'));
		const again = transaction.run();
		// Long enough for a second ask to have been made
		await new Promise((resolve) => setTimeout(resolve, 20));
		expect(transaction.status).toBe('pending');
		expect(send).toHaveBeenCalledTimes(1);

		asked.resolve(HASH);
		await expect(first).resolves.toBe('stopped');
		await expect(again).resolves.toBe('done');

		expect(send).toHaveBeenCalledTimes(1);
		expect(transaction.hash).toBe(HASH);
		expect(waitForTransactionReceipt).toHaveBeenCalledTimes(1);
		expect(waitForTransactionReceipt).toHaveBeenCalledWith(
			CLIENT,
			expect.objectContaining({ hash: HASH })
		);
	});

	it('fails with what the wallet refused the first ask with, and asks anew when run after that', async () => {
		const { make } = await load();
		const asked = held<`0x${string}`>();
		const refusal = new Error('user rejected');
		const send = vi.fn().mockReturnValueOnce(asked.promise).mockResolvedValue(SECOND);
		const transaction = make({ send });

		const first = transaction.run();
		await vi.waitFor(() => expect(send).toHaveBeenCalledTimes(1));
		transaction.stop(new Error('Account changed'));
		const again = transaction.run();
		asked.reject(refusal);

		await expect(first).resolves.toBe('stopped');
		await expect(again).rejects.toBe(refusal);
		expect(send).toHaveBeenCalledTimes(1);
		expect(transaction.unmined).toBe(false);

		await expect(transaction.run()).resolves.toBe('done');
		expect(send).toHaveBeenCalledTimes(2);
		expect(transaction.hash).toBe(SECOND);
	});

	// A transaction asked for is sent once the reads have reached the block the
	// last one was mined in, which takes a request, or seconds with a node that
	// is behind. This one was asked for: were they waited for, the wallet's
	// answer could come meanwhile, and be asked for a second time
	it('waits for nothing but that answer, whatever block the reads have reached', async () => {
		vi.useFakeTimers();
		const { make, loans } = await load();
		const { blockTimeOf } = await import('#lib/web3state/config.js');
		const asked = held<`0x${string}`>();
		const send = vi.fn().mockReturnValueOnce(asked.promise).mockResolvedValue(SECOND);
		const transaction = make({ send });
		const first = transaction.run();
		await vi.advanceTimersByTimeAsync(0);
		expect(send).toHaveBeenCalledTimes(1);
		// Another transaction of the app's is mined in a block the reads have not reached
		waitForTransactionReceipt.mockResolvedValueOnce({
			status: 'success',
			blockNumber: 100n,
			blockHash: '0x0000000000000000000000000000000000000000000000000000000000000064'
		});
		await make({ send: async () => SECOND, invalidates: [] }).run();
		getBlockNumber.mockResolvedValue(99n);

		transaction.stop(new Error('Account changed'));
		const again = transaction.run();
		await vi.advanceTimersByTimeAsync(2 * blockTimeOf(1));
		expect(transaction.status).toBe('pending');

		asked.resolve(HASH);
		await expect(first).resolves.toBe('stopped');
		await expect(again).resolves.toBe('done');
		expect(send).toHaveBeenCalledTimes(1);
		expect(transaction.hash).toBe(HASH);
		expect(loans).toHaveBeenCalledTimes(1);
	});
});

describe('a transaction found mined by a later run', () => {
	it('notes its nonce, and holds the next send until the reads have reached its block', async () => {
		vi.useFakeTimers();
		const { make, noted } = await load();
		waitForTransactionReceipt.mockRejectedValueOnce(new Error('rpc down'));
		const transaction = make({ send: async () => HASH });
		await expect(transaction.run()).rejects.toMatchObject({ reason: 'unconfirmed' });
		expect(noted()).toEqual([]);

		const receipt = {
			status: 'success',
			from: SENDER,
			transactionHash: HASH,
			logs: [],
			blockNumber: 100n,
			blockHash: '0x0000000000000000000000000000000000000000000000000000000000000064'
		};
		getTransactionReceipt.mockResolvedValue(receipt);
		await expect(transaction.run()).resolves.toBe('done');
		expect(noted()).toEqual([HASH]);

		// The next transaction is simulated on what this one left behind
		getBlockNumber.mockResolvedValueOnce(99n).mockResolvedValue(100n);
		const send = vi.fn().mockResolvedValue(SECOND);
		const next = make({ send }).run();
		await vi.advanceTimersByTimeAsync(999);
		expect(send).not.toHaveBeenCalled();
		await vi.advanceTimersByTimeAsync(1);
		await expect(next).resolves.toBe('done');
	});

	it('has the reads follow a revert once: the run that saw it mined did', async () => {
		const { make, any } = await load();
		const reverted = { status: 'reverted', logs: [], transactionHash: HASH };
		const succeeded = { status: 'success', transactionHash: SECOND };
		waitForTransactionReceipt.mockResolvedValueOnce(reverted).mockResolvedValue(succeeded);
		const send = vi.fn().mockResolvedValueOnce(HASH).mockResolvedValue(SECOND);
		const transaction = make({ send });
		await expect(transaction.run()).rejects.toMatchObject({ reason: 'reverted' });
		expect(any).toHaveBeenCalledTimes(1);

		// Found reverted again, and sent anew: that one's receipt is another
		getTransactionReceipt.mockResolvedValueOnce(reverted);
		await expect(transaction.run()).resolves.toBe('done');

		expect(send).toHaveBeenCalledTimes(2);
		expect(any).toHaveBeenCalledTimes(2);
	});
});

describe('a transaction after another was mined', () => {
	it('is not sent before the reads have reached the block that one was mined in', async () => {
		vi.useFakeTimers();
		const { make } = await load();
		waitForTransactionReceipt.mockResolvedValueOnce({
			status: 'success',
			blockNumber: 100n,
			blockHash: '0x0000000000000000000000000000000000000000000000000000000000000064'
		});
		await make({ send: async () => HASH }).run();
		getBlockNumber.mockResolvedValueOnce(99n).mockResolvedValue(100n);
		const send = vi.fn().mockResolvedValue(SECOND);

		const run = make({ send }).run();
		await vi.advanceTimersByTimeAsync(999);
		expect(send).not.toHaveBeenCalled();
		await vi.advanceTimersByTimeAsync(1);

		await expect(run).resolves.toBe('done');
		expect(send).toHaveBeenCalledTimes(1);
	});

	it('fails unsent when the reads stay behind for a block', async () => {
		vi.useFakeTimers();
		const { make } = await load();
		const { blockTimeOf } = await import('#lib/web3state/config.js');
		waitForTransactionReceipt.mockResolvedValueOnce({
			status: 'success',
			blockNumber: 100n,
			blockHash: '0x0000000000000000000000000000000000000000000000000000000000000064'
		});
		await make({ send: async () => HASH }).run();
		getBlockNumber.mockResolvedValue(99n);
		const send = vi.fn().mockResolvedValue(SECOND);
		const transaction = make({ send });

		const failure = transaction.run().catch((error: unknown) => error);
		await vi.advanceTimersByTimeAsync(blockTimeOf(1));

		expect(await failure).toMatchObject({ reason: 'readsBehind' });
		expect(send).not.toHaveBeenCalled();
		expect(transaction.status).toBe('error');
	});
});

// A value read after a transaction must show what it did. The head the layer
// reads at is the one last pushed, which can be the block before the
// transaction's: the block it was mined in is noted before anything is read
describe('the reads that follow a transaction', () => {
	// A block's hash is its number again
	const hashOf = (number: bigint) => `0x${number.toString(16).padStart(64, '0')}` as const;

	const CALL = {
		address: '0x00000000000000000000000000000000000000aa',
		abi: [],
		functionName: 'balanceOf',
		args: ['0x00000000000000000000000000000000000000a1']
	} as const;

	// A value that names no tag, read through the layer as every reader reads
	async function following() {
		const readContract = vi.fn().mockResolvedValue(5n);
		vi.doMock('viem/actions', async (importOriginal) => ({
			...(await importOriginal<typeof import('viem/actions')>()),
			waitForTransactionReceipt,
			getTransactionReceipt,
			getBlockNumber,
			getBlock: async () => ({ number: 104n, hash: hashOf(104n) }),
			readContract
		}));
		const loaded = await load();
		const chain = await import('#lib/web3state/chain.js');
		const { chainHeadSeen } = await import('#lib/web3state/blockClock.js');
		loaded.any.mockImplementation(() => chain.readContract(CALL));
		chainHeadSeen({ chainId: 1, number: 104n, hash: hashOf(104n) });
		getBlockNumber.mockResolvedValue(104n);
		// The number of the block each call named, by its hash
		const readAt = () => readContract.mock.calls.map(([, call]) => BigInt(call.blockHash));
		return { ...loaded, readAt };
	}

	it('are made at the block it was mined in, not the head pushed before it', async () => {
		const { make, readAt } = await following();
		waitForTransactionReceipt.mockResolvedValue({
			status: 'success',
			blockNumber: 105n,
			blockHash: '0x0000000000000000000000000000000000000000000000000000000000000069'
		});
		const transaction = make({ send: async () => HASH });

		await transaction.run();
		await transaction.refreshed;

		expect(readAt()).toEqual([105n]);
	});

	it('are made at its block when it reverted there: gas was spent', async () => {
		const { make, readAt } = await following();
		waitForTransactionReceipt.mockResolvedValue({
			status: 'reverted',
			blockNumber: 105n,
			blockHash: '0x0000000000000000000000000000000000000000000000000000000000000069'
		});
		const transaction = make({ send: async () => HASH });

		await transaction.run().catch(() => {});
		await transaction.refreshed;

		expect(readAt()).toEqual([105n]);
	});

	it('are made at its block when a later run finds it mined', async () => {
		const { make, readAt } = await following();
		waitForTransactionReceipt.mockRejectedValueOnce(new Error('timeout'));
		const transaction = make({ send: async () => HASH });
		await transaction.run().catch(() => {});
		getTransactionReceipt.mockResolvedValueOnce({
			status: 'success',
			blockNumber: 105n,
			blockHash: '0x0000000000000000000000000000000000000000000000000000000000000069'
		});

		await transaction.run();
		await transaction.refreshed;

		expect(readAt()).toEqual([105n]);
	});

	it('are made at its block when the wallet sent it after the stop', async () => {
		const { make, any, readAt } = await following();
		const asked = held<`0x${string}`>();
		const send = vi.fn().mockReturnValue(asked.promise);
		const transaction = make({ send });
		waitForTransactionReceipt.mockResolvedValue({
			status: 'success',
			blockNumber: 105n,
			blockHash: '0x0000000000000000000000000000000000000000000000000000000000000069'
		});

		const run = transaction.run();
		await vi.waitFor(() => expect(send).toHaveBeenCalled());
		transaction.stop();
		asked.resolve(HASH);
		await run;
		await vi.waitFor(() => expect(any).toHaveBeenCalled());
		await transaction.refreshed;

		expect(readAt()).toEqual([105n]);
	});
});

// The node a transaction was sent through is asked for it, so that what
// took its place is found though the read node never heard of it. What
// becomes of the transaction then is the table's (sentTable.test.ts), with
// the real viem: these say when it is asked
describe('a transaction whose own node can be asked for it', () => {
	const ACCOUNT = '0x1111111111111111111111111111111111111111' as const;
	const sentAs = (hash: `0x${string}`) => ({ hash, from: ACCOUNT, nonce: 7 });
	const replacementOf = (call: number) =>
		(waitForTransactionReceipt.mock.calls[call]![1] as { replacement?: unknown }).replacement;

	it('asks for the transaction the wallet answered with, and waits with its sender and nonce', async () => {
		const { make } = await load();
		const lookUpSent = vi.fn(async (hash: `0x${string}`) => sentAs(hash));
		const transaction = make({ send: async () => HASH, lookUpSent });

		await expect(transaction.run()).resolves.toBe('done');

		expect(lookUpSent.mock.calls).toEqual([[HASH]]);
		expect(replacementOf(0)).toEqual(expect.objectContaining({ from: ACCOUNT, nonce: 7 }));
	});

	it('waits with no sender and nonce when it is not told where to ask', async () => {
		const { make } = await load();

		await make({ send: async () => HASH }).run();

		expect(replacementOf(0)).toBeUndefined();
	});

	it('keeps what the node said for a later run, which asks no more', async () => {
		const { make } = await load();
		waitForTransactionReceipt.mockRejectedValueOnce(new Error('RPC down'));
		const lookUpSent = vi.fn(async (hash: `0x${string}`) => sentAs(hash));
		const transaction = make({ send: async () => HASH, lookUpSent });
		await expect(transaction.run()).rejects.toMatchObject({ reason: 'unconfirmed' });

		await expect(transaction.run()).resolves.toBe('done');

		expect(lookUpSent).toHaveBeenCalledTimes(1);
		expect(replacementOf(1)).toEqual(expect.objectContaining({ from: ACCOUNT, nonce: 7 }));
	});

	it('asks again in a later run when there was nowhere to ask before', async () => {
		const { make } = await load();
		waitForTransactionReceipt.mockRejectedValueOnce(new Error('RPC down'));
		const lookUpSent = vi
			.fn<(hash: `0x${string}`) => Promise<ReturnType<typeof sentAs> | null>>()
			.mockResolvedValueOnce(null)
			.mockImplementation(async (hash) => sentAs(hash));
		const transaction = make({ send: async () => HASH, lookUpSent });
		await expect(transaction.run()).rejects.toMatchObject({ reason: 'unconfirmed' });
		expect(replacementOf(0)).toBeUndefined();

		await expect(transaction.run()).resolves.toBe('done');

		expect(lookUpSent).toHaveBeenCalledTimes(2);
		expect(replacementOf(1)).toEqual(expect.objectContaining({ from: ACCOUNT, nonce: 7 }));
	});

	it('asks for the repriced transaction it follows by the hash of that one', async () => {
		const { make } = await load();
		const mined = held<void>();
		waitForTransactionReceipt
			.mockImplementationOnce(async (_client, { onReplaced }) => {
				await mined.promise;
				onReplaced({ reason: 'repriced', transaction: { hash: SECOND } });
				return { status: 'success' };
			})
			.mockResolvedValue({ status: 'success' });
		const lookUpSent = vi.fn(async (hash: `0x${string}`) => sentAs(hash));
		const transaction = make({ send: async () => HASH, lookUpSent });
		const run = transaction.run();
		await vi.waitFor(() => expect(waitForTransactionReceipt).toHaveBeenCalledTimes(1));
		transaction.stop();
		mined.resolve();
		await expect(run).resolves.toBe('stopped');
		expect(transaction.hash).toBe(SECOND);

		// The read node does not hold its receipt yet, so it is waited for
		await expect(transaction.run()).resolves.toBe('done');

		expect(lookUpSent.mock.calls).toEqual([[HASH], [SECOND]]);
	});

	// Another account's transaction carries a request out: this wallet's node
	// did not send it
	it('never asks for the transaction of a request', async () => {
		const { make } = await load();
		const lookUpSent = vi.fn(async (hash: `0x${string}`) => sentAs(hash));
		const deferral: Deferral = { resolve: async () => HASH, judge: () => null };

		await expect(make({ send: async () => ID, deferral, lookUpSent }).run()).resolves.toBe('done');

		expect(lookUpSent).not.toHaveBeenCalled();
		expect(replacementOf(0)).toBeUndefined();
	});
});

describe('a transaction whose wallet hands back a request', () => {
	const carriedOut: Deferral = { resolve: async () => HASH, judge: () => null };

	it('keeps the request, resolves it to the transaction and waits for that', async () => {
		const { make } = await load();
		const resolved = held<`0x${string}`>();
		const resolve = vi.fn().mockReturnValue(resolved.promise);
		const transaction = make({ send: async () => ID, deferral: { ...carriedOut, resolve } });

		const run = transaction.run();
		await vi.waitFor(() => expect(resolve).toHaveBeenCalled());
		expect(resolve.mock.calls[0]![0]).toBe(ID);
		expect(transaction.id).toBe(ID);
		expect(transaction.hash).toBeNull();
		expect(transaction.status).toBe('confirming');
		expect(waitForTransactionReceipt).not.toHaveBeenCalled();

		resolved.resolve(HASH);
		await expect(run).resolves.toBe('done');
		expect(transaction.hash).toBe(HASH);
		expect(waitForTransactionReceipt).toHaveBeenCalledWith(
			CLIENT,
			expect.objectContaining({ hash: HASH })
		);
	});

	it('ends the wait for the request when it is stopped', async () => {
		const { make } = await load();
		let signal!: AbortSignal;
		const resolve = vi.fn((_id: string, given: AbortSignal) => {
			signal = given;
			return new Promise<`0x${string}`>((_, reject) =>
				given.addEventListener('abort', () => reject(new Error('aborted')))
			);
		});
		const transaction = make({ send: async () => ID, deferral: { ...carriedOut, resolve } });

		const run = transaction.run();
		await vi.waitFor(() => expect(resolve).toHaveBeenCalled());
		transaction.stop();

		await expect(run).resolves.toBe('stopped');
		expect(signal.aborted).toBe(true);
		expect(transaction.id).toBe(ID);
	});

	// Whether that transaction carried it out only its own judgement says,
	// which a run makes
	it('stays failed when it was stopped for a reason and its transaction is mined after', async () => {
		const { make, loans } = await load();
		const receipt = held<object>();
		waitForTransactionReceipt.mockReturnValue(receipt.promise);
		const transaction = make({ send: async () => ID, deferral: carriedOut });

		void transaction.run();
		await vi.waitFor(() => expect(waitForTransactionReceipt).toHaveBeenCalled());
		transaction.stop(new Error('Account changed'));
		receipt.resolve({ status: 'success', logs: [] });
		await vi.waitFor(() => expect(loans).toHaveBeenCalledTimes(1));

		expect(transaction.status).toBe('error');
		expect(transaction.id).toBe(ID);
	});

	it('judges the receipt by the request, with the logs it mined with', async () => {
		const { make } = await load();
		const logs = [{ address: '0xsafe' }];
		waitForTransactionReceipt.mockResolvedValue({ status: 'success', logs });
		const judge = vi.fn().mockReturnValue(null);

		await make({ send: async () => ID, deferral: { ...carriedOut, judge } }).run();

		expect(judge).toHaveBeenCalledWith(logs, ID);
	});

	/**
	 * What becomes of a request as the transaction named for it ends, and what
	 * a run after that does. The request stands, to be resolved again: proposed
	 * anew it could be carried out twice. Unless it ran and failed, or is that
	 * transaction itself (a wallet that carries one out at once answers with
	 * its hash, and the resolver hands it back), which nothing else carries out:
	 * then the wallet is asked anew
	 */
	describe('whose transaction', () => {
		const mined = { status: 'success', logs: [] };
		const inItsPlace = (reason: string) => async (_client: unknown, wait: unknown) => {
			(wait as { onReplaced: (r: object) => void }).onReplaced({
				reason,
				transaction: { hash: SECOND }
			});
			return mined;
		};
		// What the resolver names: the transaction that carries the request out,
		// or the request, which was that transaction from the start
		const NAMED = { 'another transaction': HASH, 'the request itself': ID };
		const ENDS = {
			'carries it out': { wait: async () => mined },
			'turns out another one': {
				wait: async () => mined,
				judged: { message: 'another transaction', spent: false }
			},
			'has it run and fail': {
				wait: async () => mined,
				judged: { message: 'the call inside it failed', spent: true }
			},
			reverts: { wait: async () => ({ status: 'reverted', logs: [] }), judged: undefined },
			'is repriced': { wait: inItsPlace('repriced'), judged: undefined },
			'is cancelled': { wait: inItsPlace('cancelled'), judged: undefined },
			'is replaced': { wait: inItsPlace('replaced'), judged: undefined }
		};

		it.each([
			[
				'another transaction',
				'carries it out',
				{ status: 'success', hash: HASH, id: ID },
				'is done'
			],
			[
				'another transaction',
				'turns out another one',
				{ status: 'error', hash: null, id: ID },
				'resolves it'
			],
			[
				'another transaction',
				'has it run and fail',
				{ status: 'error', hash: HASH, id: ID },
				'asks anew'
			],
			['another transaction', 'reverts', { status: 'error', hash: null, id: ID }, 'resolves it'],
			[
				'another transaction',
				'is repriced',
				{ status: 'success', hash: SECOND, id: ID },
				'is done'
			],
			[
				'another transaction',
				'is cancelled',
				{ status: 'error', hash: null, id: ID },
				'resolves it'
			],
			[
				'another transaction',
				'is replaced',
				{ status: 'error', hash: null, id: ID },
				'resolves it'
			],
			['the request itself', 'carries it out', { status: 'success', hash: ID, id: ID }, 'is done'],
			[
				'the request itself',
				'turns out another one',
				{ status: 'error', hash: null, id: ID },
				'resolves it'
			],
			[
				'the request itself',
				'has it run and fail',
				{ status: 'error', hash: ID, id: ID },
				'asks anew'
			],
			['the request itself', 'reverts', { status: 'error', hash: ID, id: ID }, 'asks anew'],
			[
				'the request itself',
				'is repriced',
				{ status: 'success', hash: SECOND, id: SECOND },
				'is done'
			],
			[
				'the request itself',
				'is cancelled',
				{ status: 'error', hash: null, id: null },
				'asks anew'
			],
			['the request itself', 'is replaced', { status: 'error', hash: null, id: null }, 'asks anew']
		] as const)('(%s) %s: held as %o, and a run after that %s', async (named, end, held, then) => {
			const { make } = await load();
			const { wait, judged } = ENDS[end] as { wait: () => Promise<object>; judged?: object };
			waitForTransactionReceipt.mockImplementationOnce(wait).mockResolvedValue(mined);
			getTransactionReceipt.mockImplementation(async () =>
				end === 'reverts' ? { status: 'reverted', logs: [] } : mined
			);
			const send = vi.fn().mockResolvedValue(ID);
			const resolve = vi.fn().mockResolvedValue(NAMED[named]);
			// What is named second does the work
			const judge = vi.fn(() => (resolve.mock.calls.length > 1 ? null : (judged ?? null)));
			const transaction = make({ send, deferral: { resolve, judge } as Deferral });

			await transaction.run().catch(() => {});

			const { status, hash, id } = transaction;
			expect({ status, hash, id }).toEqual(held);

			await expect(transaction.run()).resolves.toBe('done');
			expect(send).toHaveBeenCalledTimes(then === 'asks anew' ? 2 : 1);
			expect(resolve).toHaveBeenCalledTimes(then === 'is done' ? 1 : 2);
		});

		it.each([
			['is another one', { message: 'another transaction', spent: false }],
			['had it run and fail', { message: 'the call inside it failed', spent: true }]
		])('fails with what the judgement says where it %s', async (_which, judged) => {
			const { make } = await load();
			const transaction = make({
				send: async () => ID,
				deferral: { ...carriedOut, judge: () => judged }
			});

			await expect(transaction.run()).rejects.toThrow(judged.message);
		});

		// The judge looks for the request in the transaction that was mined
		it('is judged as the repriced one where it is the request itself', async () => {
			const { make } = await load();
			waitForTransactionReceipt.mockImplementationOnce(inItsPlace('repriced'));
			const judge = vi.fn().mockReturnValue(null);

			await make({ send: async () => ID, deferral: { resolve: async () => ID, judge } }).run();

			expect(judge).toHaveBeenCalledWith([], SECOND);
		});
	});

	// Whoever holds the request keeps it: nothing of the account's is on its way
	it('is not unmined when the wait for its receipt fails', async () => {
		const { make } = await load();
		waitForTransactionReceipt.mockRejectedValueOnce(new Error('timeout'));
		const transaction = make({ send: async () => ID, deferral: carriedOut });

		await expect(transaction.run()).rejects.toMatchObject({ reason: 'unconfirmed' });

		expect(transaction.unmined).toBe(false);
	});
});

// An app of several chains can turn to another while one is on its way. What
// is asked and noted of the transaction was of whichever chain was read by
// then: its block, a floor no block of that chain is past, kept the subgraph
// of that chain from answering
describe('a Web3Transaction whose app reads another chain by the time it is mined', () => {
	const receipt = {
		status: 'success',
		from: SENDER,
		transactionHash: HASH,
		blockNumber: 9_000n,
		blockHash: `0x${'9'.repeat(64)}`
	};

	async function between() {
		const loaded = await load();
		const { configure } = await import('#lib/web3state/config.js');
		const { minedFloor } = await import('#lib/web3state/position.js');
		const { noncesOf } = await import('#lib/web3state/nonces.js');
		const app = { chain: 1 };
		const clients: (number | undefined)[] = [];
		const wagmi = {
			chains: [],
			getClient: (of?: { chainId?: number }) => {
				clients.push(of?.chainId);
				return CLIENT;
			}
		} as unknown as Config;
		configure({ wagmi, chain: { id: () => app.chain } });
		// What is known of each chain: the block noted, and the nonces to read
		const known = () =>
			[1, 10].map((chain) => ({
				floor: minedFloor(chain)?.number ?? null,
				nonces: noncesOf(SENDER, chain).unread
			}));
		return { ...loaded, app, clients, known };
	}

	it('is waited for, and noted, on the chain it was sent on', async () => {
		const { make, app, clients, known } = await between();
		const mining = held<typeof receipt>();
		waitForTransactionReceipt.mockReturnValueOnce(mining.promise);
		const transaction = make({ send: async () => HASH });

		const run = transaction.run();
		await vi.waitFor(() => expect(waitForTransactionReceipt).toHaveBeenCalled());
		app.chain = 10;
		mining.resolve(receipt);
		await run;

		expect(clients).toEqual([1]);
		expect(known()).toEqual([
			{ floor: 9_000n, nonces: [HASH] },
			{ floor: null, nonces: [] }
		]);
	});

	// The write a transaction hands its send is its own, of the chain it is
	// of: until 2026-12-24 a send imported one that went by the chain the app
	// read as it was called, so a send that waited first wrote on the chain
	// the app had turned to, and its receipt was asked of the one before
	it('writes on the chain its receipt is asked of, though its send waits and the app turns to another first', async () => {
		const simulateContract = vi.fn().mockResolvedValue({});
		const estimateGas = vi.fn().mockResolvedValue(21_000n);
		const writeContract = vi.fn().mockResolvedValue(HASH);
		vi.doMock('@wagmi/core', () => ({
			writeContract
		}));
		vi.doMock('viem/actions', async (importOriginal) => ({
			...(await importOriginal<typeof import('viem/actions')>()),
			getTransactionReceipt,
			getBlockNumber,
			simulateContract,
			// Who signs has no code, so the write is sent with gas over its estimate
			getBlock: async () => ({ number: 104n, hash: `0x${'0'.repeat(62)}68` }),
			getCode: async () => undefined,
			estimateGas,
			waitForTransactionReceipt
		}));
		const { app, clients, known } = await between();
		const { configure } = await import('#lib/web3state/config.js');
		configure({
			signer: { account: () => SENDER, chainId: () => app.chain, onChange: () => () => {} }
		});
		const { Web3Transaction } = await import('#lib/web3state/web3Transaction.svelte.js');
		waitForTransactionReceipt.mockResolvedValueOnce(receipt);
		const waited = held<void>();
		const began = vi.fn();
		const transaction = new Web3Transaction({
			invalidates: [],
			send: async (writeContract) => {
				began();
				await waited.promise;
				return writeContract({
					address: SENDER,
					abi: [
						{
							type: 'function',
							name: 'lever',
							inputs: [],
							outputs: [],
							stateMutability: 'nonpayable'
						}
					],
					functionName: 'lever'
				});
			}
		});

		const run = transaction.run();
		await vi.waitFor(() => expect(began).toHaveBeenCalled());
		app.chain = 10;
		waited.resolve();
		await run;

		// The simulation and the gas estimate go out through the client of the
		// chain the transaction is of, as its code and its receipt are asked,
		// and the wallet is asked to write on that chain
		expect(writeContract.mock.calls[0]![1].chainId).toBe(1);
		expect(simulateContract).toHaveBeenCalledTimes(1);
		expect(estimateGas).toHaveBeenCalledTimes(1);
		expect(new Set(clients)).toEqual(new Set([1]));
		expect(known()).toEqual([
			{ floor: 9_000n, nonces: [HASH] },
			{ floor: null, nonces: [] }
		]);
	});

	it('is looked for there by a run after its wait failed, and sent anew on the chain the app reads', async () => {
		const { make, app, clients } = await between();
		waitForTransactionReceipt
			.mockRejectedValueOnce(new Error('rpc down'))
			.mockResolvedValueOnce({ ...receipt, status: 'reverted', logs: [] })
			.mockResolvedValueOnce(receipt);
		const send = vi.fn().mockResolvedValueOnce(HASH).mockResolvedValueOnce(SECOND);
		const transaction = make({ send });
		await expect(transaction.run()).rejects.toMatchObject({ reason: 'unconfirmed' });

		app.chain = 10;
		await expect(transaction.run()).rejects.toMatchObject({ reason: 'reverted' });
		// The receipt is looked for through the client of the chain it was sent on
		expect(getTransactionReceipt.mock.calls.map(([, asked]) => asked)).toEqual([{ hash: HASH }]);
		expect(clients).toEqual([1, 1, 1]);

		getTransactionReceipt.mockResolvedValueOnce({ ...receipt, status: 'reverted', logs: [] });
		await transaction.run();
		expect(send).toHaveBeenCalledTimes(2);
		// What was sent on chain 1 is looked for and waited for there, each
		// through that chain's client, and only the one sent anew is of chain 10
		expect(clients).toEqual([1, 1, 1, 1, 10]);
	});
});

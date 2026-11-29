import { describe, it, expect } from 'vitest';
import { Web3Sequence } from '#lib/query/index.js';

/**
 * Reads a store runs in turn: a run another has overtaken, or a clear has
 * stopped, asks nothing more, so a slow earlier sequence can't be asked last
 * and win (troves, governance, the RPC check).
 */

function deferred<T>() {
	let resolve!: (value: T) => void;
	let reject!: (error: unknown) => void;
	const promise = new Promise<T>((res, rej) => {
		resolve = res;
		reject = rej;
	});
	return { promise, resolve, reject };
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

/** Whether `promise` has settled yet */
function watch(promise: Promise<unknown>) {
	const state = { settled: false };
	promise.then(
		() => (state.settled = true),
		() => (state.settled = true)
	);
	return state;
}

describe('Web3Sequence', () => {
	it('hands each step what its work brought while the run is the latest', async () => {
		const sequence = new Web3Sequence();
		const seen: number[] = [];

		await sequence.run(async (step) => {
			seen.push(await step(Promise.resolve(1)));
			seen.push(await step(Promise.resolve(seen[0]! + 1)));
		});

		expect(seen).toEqual([1, 2]);
	});

	it('runs nothing more of an overtaken run, not even its finally', async () => {
		const sequence = new Web3Sequence();
		const first = deferred<string>();
		const after: string[] = [];

		void sequence.run(async (step) => {
			try {
				after.push(await step(first.promise));
			} finally {
				after.push('finally');
			}
		});
		void sequence.run(async () => {});
		first.resolve('stale');
		await settle();

		expect(after).toEqual([]);
	});

	it('hides the failure of an overtaken run from its catch', async () => {
		const sequence = new Web3Sequence();
		const first = deferred<string>();
		const caught: unknown[] = [];

		void sequence.run(async (step) => {
			try {
				await step(first.promise);
			} catch (error) {
				caught.push(error);
			}
		});
		void sequence.run(async () => {});
		first.reject(new Error('down'));
		await settle();

		expect(caught).toEqual([]);
	});

	it("throws the latest run's failure at its step", async () => {
		const sequence = new Web3Sequence();
		const caught: unknown[] = [];
		const failure = new Error('down');

		await sequence.run(async (step) => {
			try {
				await step(Promise.reject(failure));
			} catch (error) {
				caught.push(error);
			}
		});

		expect(caught).toEqual([failure]);
	});

	it('is running while the latest run is, whatever an overtaken one does', async () => {
		const sequence = new Web3Sequence();
		const first = deferred<void>();
		const second = deferred<void>();
		expect(sequence.running).toBe(false);

		void sequence.run((step) => step(first.promise));
		const latest = sequence.run((step) => step(second.promise));
		first.resolve();
		await settle();
		expect(sequence.running).toBe(true);

		second.resolve();
		await latest;
		expect(sequence.running).toBe(false);
	});

	// Its end is a microtask after its last step, by which time another may run
	it('is not ended by a run that finishes once another has begun', async () => {
		const sequence = new Web3Sequence();
		const second = deferred<void>();

		void sequence.run(async () => {});
		const latest = sequence.run((step) => step(second.promise));
		await settle();
		expect(sequence.running).toBe(true);

		second.resolve();
		await latest;
		expect(sequence.running).toBe(false);
	});

	it("keeps an overtaken run's caller waiting until the run that overtook it ends", async () => {
		const sequence = new Web3Sequence();
		const first = deferred<void>();
		const second = deferred<void>();

		const overtaken = watch(sequence.run((step) => step(first.promise)));
		void sequence.run((step) => step(second.promise));
		first.resolve();
		await settle();
		expect(overtaken.settled).toBe(false);

		second.resolve();
		await settle();
		expect(overtaken.settled).toBe(true);
	});

	it('stops the run in progress, which then asks nothing more, and lets its caller go at once', async () => {
		const sequence = new Web3Sequence();
		const first = deferred<void>();
		const asked: string[] = [];

		const stopped = watch(
			sequence.run(async (step) => {
				await step(first.promise);
				asked.push('next');
			})
		);
		sequence.stop();
		expect(sequence.running).toBe(false);
		await settle();
		expect(stopped.settled).toBe(true);

		first.resolve();
		await settle();
		expect(asked).toEqual([]);
	});

	it("rejects the latest run's caller, and an overtaken one's, with what the latest run threw", async () => {
		const sequence = new Web3Sequence();
		const first = deferred<void>();
		const failure = new Error('a bug in the run');

		const overtaken = sequence.run((step) => step(first.promise));
		const latest = sequence.run(async () => {
			throw failure;
		});

		await expect(latest).rejects.toBe(failure);
		await expect(overtaken).rejects.toBe(failure);
	});
});

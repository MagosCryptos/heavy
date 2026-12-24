import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { Web3FlowSubmit } from '#lib/state/transactions/index.js';
import { describeFlowStartError } from '#lib/internals/recipes/startError.js';
import { tellLayerSettings } from '../../../mocks/flowContext.js';

/**
 * The submit around a form's start of a flow, which every form used to write
 * out (backlog N43): a pending flag for the button, and the failure for the
 * page's alert, since a start rejects before the modal exists. In the app,
 * whose root layout has told the layer how a failed start is said.
 */
await tellLayerSettings();

function deferred<T = void>() {
	let resolve!: (value: T) => void;
	let reject!: (reason: unknown) => void;
	const promise = new Promise<T>((res, rej) => {
		resolve = res;
		reject = rej;
	});
	return { promise, resolve, reject };
}

let logged: ReturnType<typeof vi.spyOn>;
beforeEach(() => {
	logged = vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => {
	logged.mockRestore();
});

describe('Web3FlowSubmit', () => {
	it('starts idle, with no error', () => {
		const action = new Web3FlowSubmit();

		expect(action.isSubmitting).toBe(false);
		expect(action.error).toBe(null);
	});

	it('is submitting while the start runs, and idle after it works', async () => {
		const action = new Web3FlowSubmit();
		const start = deferred();

		const running = action.run('borrow', () => start.promise);
		expect(action.isSubmitting).toBe(true);

		start.resolve();
		await running;
		expect(action.isSubmitting).toBe(false);
		expect(action.error).toBe(null);
		expect(logged).not.toHaveBeenCalled();
	});

	it('runs what it is given once', async () => {
		const action = new Web3FlowSubmit();
		const start = vi.fn(async () => true);

		await action.run('borrow', start);

		expect(start).toHaveBeenCalledTimes(1);
	});

	it('turns a failure into the error the page shows, and resolves', async () => {
		const action = new Web3FlowSubmit();
		const failure = new Error('allowance read failed');

		await expect(
			action.run('deposit', async () => {
				throw failure;
			})
		).resolves.toBeUndefined();

		expect(action.error).toBe(describeFlowStartError(failure));
		expect(action.error).toContain('allowance read failed');
		expect(action.isSubmitting).toBe(false);
	});

	it('logs the failure under the flow it was starting', async () => {
		const action = new Web3FlowSubmit();
		const failure = new Error('x');

		await action.run('deposit', async () => {
			throw failure;
		});

		expect(logged).toHaveBeenCalledWith('Failed to start deposit flow:', failure);
	});

	it('fails on a start that rejects after a delay too', async () => {
		const action = new Web3FlowSubmit();
		const start = deferred();

		const running = action.run('stake', () => start.promise);
		start.reject(new Error('late'));
		await running;

		expect(action.error).toContain('late');
		expect(action.isSubmitting).toBe(false);
	});

	it('clears the last error when the next run begins', async () => {
		const action = new Web3FlowSubmit();
		await action.run('borrow', async () => {
			throw new Error('first');
		});
		expect(action.error).not.toBe(null);

		const start = deferred();
		const running = action.run('borrow', () => start.promise);
		expect(action.error).toBe(null);

		start.resolve();
		await running;
		expect(action.error).toBe(null);
	});

	it('clears the error on request', async () => {
		const action = new Web3FlowSubmit();
		await action.run('borrow', async () => {
			throw new Error('first');
		});

		action.clear();

		expect(action.error).toBe(null);
	});

	describe('when a second run starts before the first finishes', () => {
		it('stays submitting until the newest run ends', async () => {
			const action = new Web3FlowSubmit();
			const first = deferred();
			const second = deferred();

			const one = action.run('earn', () => first.promise);
			const two = action.run('earn', () => second.promise);

			first.resolve();
			await one;
			expect(action.isSubmitting).toBe(true);

			second.resolve();
			await two;
			expect(action.isSubmitting).toBe(false);
		});

		it("drops the older run's failure, which the newer run has superseded", async () => {
			const action = new Web3FlowSubmit();
			const first = deferred();
			const second = deferred();

			const one = action.run('earn', () => first.promise);
			const two = action.run('earn', () => second.promise);

			first.reject(new Error('stale failure'));
			await one;
			second.resolve();
			await two;

			expect(action.error).toBe(null);
		});

		it("shows the newest run's failure", async () => {
			const action = new Web3FlowSubmit();
			const first = deferred();
			const second = deferred();

			const one = action.run('earn', () => first.promise);
			const two = action.run('earn', () => second.promise);

			first.resolve();
			second.reject(new Error('fresh failure'));
			await Promise.all([one, two]);

			expect(action.error).toContain('fresh failure');
			expect(action.isSubmitting).toBe(false);
		});
	});
});

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { onInvalidate, beforeInvalidate, invalidate } from '#lib/utils/reactive/invalidation.js';

describe('invalidation', () => {
	let errorSpy: ReturnType<typeof vi.spyOn>;
	const undo: (() => void)[] = [];

	// Every registration goes through here, so a test never leaves one behind
	function on(...args: Parameters<typeof onInvalidate>) {
		const stop = onInvalidate(...args);
		undo.push(stop);
		return stop;
	}

	beforeEach(() => {
		errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
	});

	afterEach(() => {
		undo.splice(0).forEach((stop) => stop());
		errorSpy.mockRestore();
	});

	it('runs what is registered under the tag', async () => {
		const refresh = vi.fn();
		on('balances', refresh);

		await invalidate(['balances']);

		expect(refresh).toHaveBeenCalledTimes(1);
	});

	it('leaves what is registered under other tags', async () => {
		const refresh = vi.fn();
		on('earn', refresh);

		await invalidate(['balances', 'loans']);

		expect(refresh).not.toHaveBeenCalled();
	});

	it('takes one tag or a list when registering', async () => {
		const refresh = vi.fn();
		on(['loans', 'branches'], refresh);

		await invalidate(['branches']);
		await invalidate(['loans']);

		expect(refresh).toHaveBeenCalledTimes(2);
	});

	it('runs a refresh once when it is registered under two of the tags', async () => {
		const refresh = vi.fn();
		on(['loans', 'branches'], refresh);

		await invalidate(['loans', 'branches']);

		expect(refresh).toHaveBeenCalledTimes(1);
	});

	it('runs each of several refreshes under one tag', async () => {
		const a = vi.fn();
		const b = vi.fn();
		on('loans', a);
		on('loans', b);

		await invalidate(['loans']);

		expect(a).toHaveBeenCalledTimes(1);
		expect(b).toHaveBeenCalledTimes(1);
	});

	it('stops running a refresh once it is unregistered', async () => {
		const refresh = vi.fn();
		const stop = on('balances', refresh);
		stop();

		await invalidate(['balances']);

		expect(refresh).not.toHaveBeenCalled();
	});

	it('keeps a refresh registered under a second tag when it leaves the first', async () => {
		const refresh = vi.fn();
		on('loans', refresh);
		const stop = on('balances', refresh);
		stop();

		await invalidate(['loans']);

		expect(refresh).toHaveBeenCalledTimes(1);
	});

	it('waits for every refresh to settle', async () => {
		let release!: () => void;
		let landed = false;
		on(
			'balances',
			() =>
				new Promise<void>((resolve) => {
					release = () => {
						landed = true;
						resolve();
					};
				})
		);

		const done = invalidate(['balances']);
		await Promise.resolve();
		expect(landed).toBe(false);
		release();
		await done;

		expect(landed).toBe(true);
	});

	it('goes on past a refresh that throws, or rejects, and logs it', async () => {
		const after = vi.fn();
		on('loans', () => {
			throw new Error('sync');
		});
		on('loans', () => Promise.reject(new Error('async')));
		on('loans', after);

		await expect(invalidate(['loans'])).resolves.toBeUndefined();

		expect(after).toHaveBeenCalledTimes(1);
		expect(errorSpy).toHaveBeenCalledTimes(2);
	});

	describe('beforeInvalidate', () => {
		it('runs before any refresh starts', async () => {
			const order: string[] = [];
			on('branches', () => order.push('refresh'));
			undo.push(beforeInvalidate('branches', () => order.push('forget')));

			await invalidate(['branches']);

			expect(order).toEqual(['forget', 'refresh']);
		});

		it('runs once for a hook registered under two of the tags, and not for another tag', async () => {
			const forget = vi.fn();
			undo.push(beforeInvalidate(['branches', 'loans'], forget));

			await invalidate(['branches', 'loans']);
			await invalidate(['earn']);

			expect(forget).toHaveBeenCalledTimes(1);
		});

		it('goes on to the refreshes when it throws', async () => {
			const refresh = vi.fn();
			on('branches', refresh);
			undo.push(
				beforeInvalidate('branches', () => {
					throw new Error('forget');
				})
			);

			await invalidate(['branches']);

			expect(refresh).toHaveBeenCalledTimes(1);
			expect(errorSpy).toHaveBeenCalledTimes(1);
		});
	});
});

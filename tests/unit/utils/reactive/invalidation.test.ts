import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { onInvalidate, invalidate, invalidationCount } from '#lib/utils/reactive/invalidation.js';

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

	// A read notes the count when it begins: one noted below it began before
	// the transaction landed, and a refresh must not be handed it
	describe('invalidationCount', () => {
		it('is counted before any refresh runs', async () => {
			const before = invalidationCount();
			const seen: number[] = [];
			on('branches', () => seen.push(invalidationCount()));

			await invalidate(['branches']);

			expect(seen).toEqual([before + 1]);
		});

		it('counts an invalidation that nothing is registered for', async () => {
			const before = invalidationCount();

			await invalidate(['earn']);

			expect(invalidationCount()).toBe(before + 1);
		});
	});
});

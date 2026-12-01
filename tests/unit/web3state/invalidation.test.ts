import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import {
	changeCount,
	drop,
	dropCount,
	invalidate,
	invalidationCount,
	onDrop,
	onInvalidate
} from '#lib/web3state/invalidation.js';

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

	// What named no tag: read again after any transaction
	describe('a refresh registered under no tag', () => {
		it('runs at every invalidation, whatever it names', async () => {
			const refresh = vi.fn();
			on(undefined, refresh);

			await invalidate(['balances']);
			await invalidate(['earn', 'loans']);
			await invalidate([]);

			expect(refresh).toHaveBeenCalledTimes(3);
		});

		it('runs once beside what the tags name', async () => {
			const any = vi.fn();
			const tagged = vi.fn();
			on(undefined, any);
			on('loans', tagged);

			await invalidate(['loans', 'branches']);

			expect(any).toHaveBeenCalledTimes(1);
			expect(tagged).toHaveBeenCalledTimes(1);
		});

		it('stops running once it is unregistered', async () => {
			const refresh = vi.fn();
			on(undefined, refresh)();

			await invalidate(['balances']);

			expect(refresh).not.toHaveBeenCalled();
		});
	});

	it('runs a refresh registered under an empty list at no invalidation', async () => {
		const refresh = vi.fn();
		on([], refresh);

		await invalidate(['balances', 'loans']);
		await invalidate();

		expect(refresh).not.toHaveBeenCalled();
	});

	// A transaction sent from elsewhere landed: what it changed is not known
	it('runs every refresh, each once, when no tags are given', async () => {
		const any = vi.fn();
		const loans = vi.fn();
		const both = vi.fn();
		on(undefined, any);
		on('loans', loans);
		on(['earn', 'stake'], both);

		await invalidate();

		expect(any).toHaveBeenCalledTimes(1);
		expect(loans).toHaveBeenCalledTimes(1);
		expect(both).toHaveBeenCalledTimes(1);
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

	// Terms that no longer hold, with no transaction landed
	describe('drop', () => {
		function dropped(tag: Parameters<typeof onDrop>[0], forget: () => unknown) {
			const stop = onDrop(tag, forget);
			undo.push(stop);
			return stop;
		}

		it('runs what is registered under the tag, at once, and nothing else', () => {
			const quotes = vi.fn();
			const loans = vi.fn();
			const refresh = vi.fn();
			const any = vi.fn();
			dropped('quotes', quotes);
			dropped('loans', loans);
			on('quotes', refresh);
			on(undefined, any);

			drop(['quotes']);

			expect(quotes).toHaveBeenCalledTimes(1);
			expect(loans).not.toHaveBeenCalled();
			expect(refresh).not.toHaveBeenCalled();
			expect(any).not.toHaveBeenCalled();
		});

		it('is not run by an invalidation, of its tag or of everything', async () => {
			const forget = vi.fn();
			dropped('quotes', forget);

			await invalidate(['quotes']);
			await invalidate();

			expect(forget).not.toHaveBeenCalled();
		});

		it('runs one registered under two of the tags once', () => {
			const forget = vi.fn();
			dropped('quotes', forget);
			dropped('loans', forget);

			drop(['quotes', 'loans']);

			expect(forget).toHaveBeenCalledTimes(1);
		});

		it('stops running one that is unregistered', () => {
			const forget = vi.fn();
			dropped('quotes', forget)();

			drop(['quotes']);

			expect(forget).not.toHaveBeenCalled();
		});

		it('goes on past one that throws, and logs it', () => {
			const after = vi.fn();
			dropped('quotes', () => {
				throw new Error('sync');
			});
			dropped('quotes', after);

			drop(['quotes']);

			expect(after).toHaveBeenCalledTimes(1);
			expect(errorSpy).toHaveBeenCalledTimes(1);
		});

		// No transaction landed: a read in progress of anything else is as good as it was
		it('counts no invalidation', () => {
			const before = invalidationCount();

			drop(['quotes']);

			expect(invalidationCount()).toBe(before);
			expect(invalidationCount('quotes')).toBeLessThanOrEqual(before);
		});

		// What a value nobody shows read before it is told by
		it('is counted, for the tags it names, before anything registered runs', () => {
			const before = changeCount();
			const loansBefore = dropCount('loans');
			const seen: number[] = [];
			dropped('quotes', () => seen.push(dropCount('quotes')));

			drop(['quotes']);

			expect(seen).toEqual([before + 1]);
			expect(changeCount()).toBe(before + 1);
			expect(dropCount('loans')).toBe(loansBefore);
		});
	});

	// A read notes the count when it begins: one noted below it began before
	// the transaction landed, and a refresh must not be handed it
	describe('invalidationCount', () => {
		it('counts, for the tags it is asked about, only an invalidation that named one of them or named none', async () => {
			const before = changeCount();

			await invalidate(['earn']);
			await invalidate(['loans']);
			expect(invalidationCount('earn')).toBe(before + 1);
			expect(invalidationCount(['earn', 'loans'])).toBe(before + 2);

			await invalidate();
			expect(invalidationCount('earn')).toBe(before + 3);
			// What no transaction changes
			expect(invalidationCount([])).toBe(0);
		});

		it('is counted before any refresh runs', async () => {
			const before = changeCount();
			const seen: number[] = [];
			on('branches', () => seen.push(invalidationCount()));

			await invalidate(['branches']);

			expect(seen).toEqual([before + 1]);
		});

		it('counts an invalidation that nothing is registered for', async () => {
			const before = changeCount();

			await invalidate(['earn']);

			expect(invalidationCount()).toBe(before + 1);
		});
	});
});

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { invalidate, StoreQuery } from '#lib/query/index.js';
import { queryClient } from '#lib/query/cache.js';

let keys = 0;

describe('Web3Query', () => {
	let errorSpy: ReturnType<typeof vi.spyOn>;

	beforeEach(() => {
		errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
	});

	afterEach(() => {
		queryClient.clear();
		errorSpy.mockRestore();
	});

	// The cancel settles later than the replaced read can fail: its failure is
	// not this key's, so it is neither logged nor counted towards the retry's wait
	it('neither logs nor counts the failure of a read it replaced', async () => {
		const older = Promise.withResolvers<number>();
		const newer = Promise.withResolvers<number>();
		const read = vi.fn().mockReturnValueOnce(older.promise).mockReturnValueOnce(newer.promise);
		const query = new StoreQuery<number>({ label: 'read test value', key: ['test', keys++], read });
		void query.refresh();

		await invalidate([]);
		const replacing = query.refresh();
		older.reject(new Error('rpc down'));
		newer.resolve(2);
		await replacing;

		expect(read).toHaveBeenCalledTimes(2);
		expect(query.current).toBe(2);
		expect(errorSpy).not.toHaveBeenCalled();
	});
});

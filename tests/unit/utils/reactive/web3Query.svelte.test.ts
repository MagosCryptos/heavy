import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { Web3Query, queryClient } from '#lib/utils/reactive/web3Query.svelte.js';
import { invalidate } from '#lib/utils/reactive/invalidation.js';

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
		const query = new Web3Query<number>({ label: 'read test value' });
		query.select({ key: ['test', keys++], read });
		void query.fetch();

		await invalidate([]);
		const replacing = query.fetch();
		older.reject(new Error('rpc down'));
		newer.resolve(2);
		await replacing;

		expect(read).toHaveBeenCalledTimes(2);
		expect(query.current).toBe(2);
		expect(errorSpy).not.toHaveBeenCalled();
		query.destroy();
	});
});

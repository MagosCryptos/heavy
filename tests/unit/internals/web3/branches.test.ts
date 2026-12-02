import { describe, it, expect, afterEach, vi } from 'vitest';

/**
 * The branch registry: BRANCHES (from PUBLIC_COLL_n_*) is the one source of
 * branch symbols, and the WETH branch is the one whose collateral is WETH.
 */

const WETH = '0x0000000000000000000000000000000000000009';

afterEach(() => {
	vi.doUnmock('$app/env/public');
	vi.doUnmock('@wagmi/core');
	vi.resetModules();
});

describe('findBranch', () => {
	it('finds a branch by its symbol in any case, and nothing for another', async () => {
		const { findBranch } = await import('#lib/internals/web3/env.js');

		expect(findBranch('wsteth')?.id).toBe(1);
		expect(findBranch('RETH')?.id).toBe(2);
		expect(findBranch('eth')?.id).toBe(0);
		expect(findBranch('btc')).toBeUndefined();
	});
});

describe('toBranchId', () => {
	it('is the id of each branch of the deployment', async () => {
		const { toBranchId } = await import('#lib/internals/web3/env.js');

		expect([0, 1, 2].map(toBranchId)).toEqual([0, 1, 2]);
	});

	// What the subgraph or a URL says is a number, not a branch
	it('is null for a number that is no branch', async () => {
		const { toBranchId } = await import('#lib/internals/web3/env.js');

		for (const value of [3, 7, -1, 0.5, 1.5, NaN, Infinity]) {
			expect(toBranchId(value)).toBeNull();
		}
	});
});

describe('isWethBranch', () => {
	it('is the ETH branch on this deployment, whose collateral is WETH', async () => {
		const { isWethBranch } = await import('#lib/internals/web3/env.js');

		expect([0, 1, 2].map((id) => isWethBranch(id as 0 | 1 | 2))).toEqual([true, false, false]);
	});

	// Decided by the collateral token, not by an id or a symbol: on a
	// deployment that lists WETH last, branch 2 takes and returns native ETH
	it('follows WETH to whichever branch holds it', async () => {
		vi.resetModules();
		vi.doMock('$app/env/public', async (importOriginal) => ({
			...(await importOriginal<Record<string, string>>()),
			PUBLIC_COLL_0_CONTRACT_COLL_TOKEN: '0x0000000000000000000000000000000000000013',
			PUBLIC_COLL_2_CONTRACT_COLL_TOKEN: WETH
		}));
		const balances = {
			getBalance: vi.fn(async () => ({ value: 7n })),
			readContract: vi.fn(async () => 3n)
		};
		vi.doMock('@wagmi/core', async (importOriginal) => ({
			...(await importOriginal<typeof import('@wagmi/core')>()),
			getBlockNumber: async () => 1n,
			getBlock: async () => ({
				number: 1n,
				hash: '0x0000000000000000000000000000000000000000000000000000000000000001'
			}),
			getClient: () => undefined,
			...balances
		}));
		const { isWethBranch } = await import('#lib/internals/web3/env.js');
		const { readCollateralBalance } = await import('#lib/internals/web3/balances.js');
		const account = '0x1111111111111111111111111111111111111111';

		expect([0, 1, 2].map((id) => isWethBranch(id as 0 | 1 | 2))).toEqual([false, false, true]);
		expect(await readCollateralBalance(2, account)).toBe(7n);
		expect(await readCollateralBalance(0, account)).toBe(3n);
		expect(balances.getBalance).toHaveBeenCalledTimes(1);
	});
});

import { describe, it, expect, beforeEach, vi } from 'vitest';

const ACCOUNT = '0x1111111111111111111111111111111111111111' as const;

const readContract = vi.fn();
vi.mock('@wagmi/core', async (importOriginal) => ({
	...(await importOriginal<typeof import('@wagmi/core')>())
}));
vi.mock('viem/actions', async (importOriginal) => ({
	...(await importOriginal<typeof import('viem/actions')>()),
	getBlockNumber: async () => 1n,
	getBlock: async () => ({
		number: 1n,
		hash: '0x0000000000000000000000000000000000000000000000000000000000000001'
	}),
	readContract: (...args: unknown[]) => readContract(...args)
}));

const { readV1Stake, readV1StabilityPoolLqtyGain } = await import('#lib/internals/legacy/v1.js');
const { getProtocolContract } = await import('#lib/internals/web3/index.js');

beforeEach(() => {
	readContract.mockReset().mockResolvedValue(7n);
});

describe('Liquity V1 readers', () => {
	it("reads the account's own V1 stake from LQTYStaking", async () => {
		expect(await readV1Stake(ACCOUNT)).toBe(7n);
		expect(readContract.mock.calls[0]![1]).toMatchObject({
			address: getProtocolContract('LqtyStaking').address,
			functionName: 'stakes',
			args: [ACCOUNT]
		});
	});

	it("reads the account's unclaimed LQTY from V1's Stability Pool", async () => {
		expect(await readV1StabilityPoolLqtyGain(ACCOUNT)).toBe(7n);
		expect(readContract.mock.calls[0]![1]).toMatchObject({
			address: '0x66017D22b0f8556afDd19FC67041899Eb65a21bb',
			functionName: 'getDepositorLQTYGain',
			args: [ACCOUNT]
		});
	});
});

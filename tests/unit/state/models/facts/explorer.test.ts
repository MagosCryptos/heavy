import { describe, it, expect, beforeEach, vi } from 'vitest';

const SAFE = '0x5afe5afe5afe5afe5afe5afe5afe5afe5afe5afe' as const;
const HASH = `0x${'ab'.repeat(32)}` as const;

let chainId: number;
vi.mock('#lib/internals/web3/env.js', () => ({
	CHAIN_CONFIG: {
		get id() {
			return chainId;
		}
	},
	getBranch: () => ({ contracts: {} })
}));

const { getSafeTxUrl } = await import('#lib/state/models/facts/explorer.js');

beforeEach(() => {
	chainId = 1;
});

describe('getSafeTxUrl', () => {
	it('names the chain by its Safe app prefix: eth on mainnet, sep on Sepolia', () => {
		expect(getSafeTxUrl(SAFE, HASH)).toBe(
			`https://app.safe.global/transactions/tx?id=multisig_${SAFE}_${HASH}&safe=eth:${SAFE}`
		);
		chainId = 11155111;
		expect(getSafeTxUrl(SAFE, HASH)).toBe(
			`https://app.safe.global/transactions/tx?id=multisig_${SAFE}_${HASH}&safe=sep:${SAFE}`
		);
	});

	it('gives no link on a chain it has no prefix for', () => {
		chainId = 31337;
		expect(getSafeTxUrl(SAFE, HASH)).toBeNull();
	});
});

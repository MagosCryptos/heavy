import { describe, it, expect, vi } from 'vitest';

/**
 * The account page's balances, for any account. A token whose read failed
 * showed as a zero balance.
 */

const VIEWED = '0x5555555555555555555555555555555555555555' as const;
const WAD = 10n ** 18n;

const getBalance = vi.fn();
const readContracts = vi.fn();
vi.mock('@wagmi/core', async (importOriginal) => ({
	...(await importOriginal<typeof import('@wagmi/core')>()),
	getBalance: (...args: unknown[]) => getBalance(...args),
	readContracts: (...args: unknown[]) => readContracts(...args)
}));

const { readTokenBalances } = await import('#lib/web3/balances.js');

describe('readTokenBalances', () => {
	it("reads the account's tokens in one multicall, and a failed one is null", async () => {
		getBalance.mockResolvedValue({ value: 2n * WAD });
		readContracts.mockResolvedValue([
			{ status: 'success', result: 3n * WAD },
			{ status: 'failure', error: new Error('429') },
			{ status: 'success', result: 1500n * WAD },
			{ status: 'success', result: 0n }
		]);

		const balances = await readTokenBalances(VIEWED);

		expect(getBalance).toHaveBeenCalledWith(expect.anything(), { address: VIEWED });
		const [, { contracts }] = readContracts.mock.calls[0];
		for (const contract of contracts) expect(contract.args).toEqual([VIEWED]);
		expect(Object.fromEntries(balances.map((b) => [b.symbol, b.balance]))).toEqual({
			ETH: 2n * WAD,
			wstETH: 3n * WAD,
			rETH: null,
			BOLD: 1500n * WAD,
			LQTY: 0n
		});
	});
});

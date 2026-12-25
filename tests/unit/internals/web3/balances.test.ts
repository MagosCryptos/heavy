import { describe, it, expect, vi, beforeEach } from 'vitest';

/**
 * The account page's balances, for any account. A token whose read failed
 * showed as a zero balance.
 */

const VIEWED = '0x5555555555555555555555555555555555555555' as const;
const WAD = 10n ** 18n;

const getBalance = vi.fn();
const readContract = vi.fn();
const readContracts = vi.fn();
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
	getBalance: (...args: unknown[]) => getBalance(...args),
	readContract: (...args: unknown[]) => readContract(...args),
	multicall: (...args: unknown[]) => readContracts(...args)
}));

const {
	readBoldBalance,
	readEthBalance,
	readLqtyBalance,
	readCollateralBalance,
	readTokenBalances
} = await import('#lib/internals/web3/balances.js');
const { getBranchContract, getProtocolContract } = await import('#lib/internals/web3/contracts.js');

beforeEach(() => {
	getBalance.mockReset();
	readContract.mockReset();
	readContracts.mockReset();
});

describe('single balances', () => {
	// The wallet menu's ETH and a form's collateral on the ETH branch are one
	// figure: read once for both, and never two answers on one page
	it("reads the ETH branch's collateral as the account's ETH, once for both", async () => {
		getBalance.mockResolvedValue(3n * WAD);

		expect(await readEthBalance(VIEWED)).toBe(3n * WAD);
		expect(await readCollateralBalance(0, VIEWED)).toBe(3n * WAD);

		expect(getBalance).toHaveBeenCalledTimes(1);
		expect(readContract).not.toHaveBeenCalled();
	});

	it("reads the account's BOLD from the BOLD token", async () => {
		readContract.mockResolvedValue(7n * WAD);

		expect(await readBoldBalance(VIEWED)).toBe(7n * WAD);
		expect(readContract).toHaveBeenCalledWith(
			expect.anything(),
			expect.objectContaining({
				address: getProtocolContract('BoldToken').address,
				functionName: 'balanceOf',
				args: [VIEWED]
			})
		);
	});

	it("reads the account's LQTY from the LQTY token", async () => {
		readContract.mockResolvedValue(9n * WAD);

		expect(await readLqtyBalance(VIEWED)).toBe(9n * WAD);
		expect(readContract).toHaveBeenCalledWith(
			expect.anything(),
			expect.objectContaining({
				address: getProtocolContract('LqtyToken').address,
				functionName: 'balanceOf',
				args: [VIEWED]
			})
		);
	});

	// The ETH branch is opened through the raw-ETH zapper
	it('reads native ETH as the ETH branch collateral', async () => {
		getBalance.mockResolvedValue(3n * WAD);

		expect(await readCollateralBalance(0, VIEWED)).toBe(3n * WAD);
		expect(getBalance).toHaveBeenCalledWith(
			expect.anything(),
			expect.objectContaining({ address: VIEWED })
		);
		expect(readContract).not.toHaveBeenCalled();
	});

	it.each([1, 2] as const)(
		"reads a liquid staking branch's collateral token (%i)",
		async (branch) => {
			readContract.mockResolvedValue(4n * WAD);

			expect(await readCollateralBalance(branch, VIEWED)).toBe(4n * WAD);
			expect(readContract).toHaveBeenCalledWith(
				expect.anything(),
				expect.objectContaining({
					address: getBranchContract(branch, 'CollToken').address,
					functionName: 'balanceOf',
					args: [VIEWED]
				})
			);
			expect(getBalance).not.toHaveBeenCalled();
		}
	);

	it('does not read a failed balance as zero', async () => {
		readContract.mockRejectedValue(new Error('429'));

		await expect(readBoldBalance(VIEWED)).rejects.toThrow('429');
	});
});

describe('readTokenBalances', () => {
	it("reads the account's tokens in one multicall, and a failed one is null", async () => {
		getBalance.mockResolvedValue(2n * WAD);
		readContracts.mockResolvedValue([
			{ status: 'success', result: 3n * WAD },
			{ status: 'failure', error: new Error('429') },
			{ status: 'success', result: 1500n * WAD },
			{ status: 'success', result: 0n }
		]);

		const balances = await readTokenBalances(VIEWED);

		expect(getBalance).toHaveBeenCalledWith(
			expect.anything(),
			expect.objectContaining({ address: VIEWED })
		);
		// In the order the answers are given names below
		const [, { contracts }] = readContracts.mock.calls[0]!;
		expect(
			contracts.map(({ address, args }: { address: string; args: unknown[] }) => [address, args])
		).toEqual(
			[
				getBranchContract(1, 'CollToken'),
				getBranchContract(2, 'CollToken'),
				getProtocolContract('BoldToken'),
				getProtocolContract('LqtyToken')
			].map(({ address }) => [address, [VIEWED]])
		);
		expect(Object.fromEntries(balances.map((b) => [b.symbol, b.balance]))).toEqual({
			ETH: 2n * WAD,
			wstETH: 3n * WAD,
			rETH: null,
			BOLD: 1500n * WAD,
			LQTY: 0n
		});
	});
});

import { describe, it, expect, beforeEach, vi } from 'vitest';
import type { InterestRateBracket } from '#lib/internals/graphql/queries/stats.js';

const graphQuery = vi.fn();
vi.mock('#lib/internals/graphql/index.js', () => ({
	graphQuery: (...args: unknown[]) => graphQuery(...args)
}));

const { readInterestRateBrackets, debtInFront, averageInterestRate, rateChartData } =
	await import('#lib/internals/troves/brackets.js');
const { parseRatePercent } = await import('#lib/utils/decimal.js');

const E18 = 10n ** 18n;

/** A rate typed as a percent, as the exact 18-decimal fraction a trove holds */
function rate(percent: string): bigint {
	const parsed = parseRatePercent(percent);
	if (parsed === null) throw new Error(`not a rate: ${percent}`);
	return parsed;
}

/** A bracket of `debt` BOLD at `ratePercent` on a branch, as the subgraph rows it */
function bracket(branch: number, ratePercent: number, debt: bigint): InterestRateBracket {
	const rate = BigInt(Math.round(ratePercent * 1000)) * 10n ** 13n;
	return {
		id: `${branch}:${rate}`,
		collateral: { collIndex: branch },
		rate: String(rate),
		totalDebt: String(debt * E18)
	};
}

// ETH 5% -> 1M and 7% -> 500K; WSTETH 6% -> 2M; RETH 5.5% -> 750K
const BRACKETS = [
	bracket(0, 5, 1_000_000n),
	bracket(0, 7, 500_000n),
	bracket(1, 6, 2_000_000n),
	bracket(2, 5.5, 750_000n)
];

describe('debtInFront', () => {
	it('sums debt in lower-rate brackets and the branch total', () => {
		// A trove at 6% sits behind the 5% bracket only
		expect(debtInFront(BRACKETS, 0, rate('6'))).toEqual({
			debtInFront: 1_000_000n * E18,
			branchTotalDebt: 1_500_000n * E18
		});
	});

	it("excludes the trove's own bracket via a strictly-lower comparison", () => {
		expect(debtInFront(BRACKETS, 0, rate('5'))).toEqual({
			debtInFront: 0n,
			branchTotalDebt: 1_500_000n * E18
		});
	});

	// Brackets are 0.1% wide and keyed by their floored rate. Comparing against
	// the exact rate makes 5.01% count the entire 5.0% bucket as being in
	// front, including the troves inside it that redeem AFTER this one. On the
	// live ETH branch the biggest bucket is ~31% of branch debt, which is
	// enough to flip the risk badge.
	it("does not credit the whole of the trove's own bracket to a rate just above it", () => {
		expect(debtInFront(BRACKETS, 0, rate('5.01')).debtInFront).toBe(0n);
		expect(debtInFront(BRACKETS, 0, rate('5.09')).debtInFront).toBe(0n);
	});

	it('keeps a boundary rate in its own bracket', () => {
		expect(debtInFront(BRACKETS, 2, rate('5.5')).debtInFront).toBe(0n);
		expect(debtInFront(BRACKETS, 0, rate('5.1')).debtInFront).toBe(1_000_000n * E18);
	});

	it('counts all lower brackets when the rate is above them', () => {
		expect(debtInFront(BRACKETS, 0, rate('8')).debtInFront).toBe(1_500_000n * E18);
	});

	it('isolates debt to the requested branch', () => {
		// WSTETH has a single 6% bracket; ETH's 1.5M must not leak in
		expect(debtInFront(BRACKETS, 1, rate('10'))).toEqual({
			debtInFront: 2_000_000n * E18,
			branchTotalDebt: 2_000_000n * E18
		});
	});

	// The subgraph floors the exact rate. Rounded to 0.001% first, as the
	// percent was, 5.4995% to 5.4999% went to the 5.5% bracket and counted
	// their own 5.4% bracket as in front: the risk shown too low.
	it('floors a rate just under a boundary into the bracket below it, as the subgraph does', () => {
		const brackets = [bracket(0, 5.4, 1_000_000n), bracket(0, 5.5, 500_000n)];

		// The last is one wei of rate under 5.5%
		for (const justUnder of ['5.4995', '5.4999', '5.4999999999999999']) {
			expect(debtInFront(brackets, 0, rate(justUnder)).debtInFront, justUnder).toBe(0n);
		}
		expect(debtInFront(brackets, 0, rate('5.5')).debtInFront).toBe(1_000_000n * E18);
	});

	it('has nothing in front of a rate of 0', () => {
		expect(debtInFront(BRACKETS, 0, 0n).debtInFront).toBe(0n);
	});
});

describe('averageInterestRate', () => {
	it('is the debt-weighted mean rate as a percent', () => {
		// ETH: (0.05*1M + 0.07*500K) / 1.5M = 5.6667%
		expect(averageInterestRate(BRACKETS, 0)).toBeCloseTo(5.6667, 3);
		expect(averageInterestRate(BRACKETS, 1)).toBeCloseTo(6.0, 5);
		expect(averageInterestRate(BRACKETS, 2)).toBeCloseTo(5.5, 5);
	});

	it('is null for a branch with no debt', () => {
		expect(averageInterestRate(BRACKETS, 5)).toBeNull();
		expect(averageInterestRate([bracket(0, 5, 0n)], 0)).toBeNull();
	});
});

describe('rateChartData', () => {
	it('lists the branch brackets ascending by rate, as percents', () => {
		expect(rateChartData([BRACKETS[1]!, BRACKETS[0]!, BRACKETS[2]!], 0)).toEqual([
			{ rate: 5, debt: 1_000_000n * E18 },
			{ rate: 7, debt: 500_000n * E18 }
		]);
	});

	it('is empty for a branch with no brackets', () => {
		expect(rateChartData(BRACKETS, 5)).toEqual([]);
	});
});

describe('readInterestRateBrackets', () => {
	/** A page of N brackets on one branch, ids ascending from `from` */
	function page(count: number, from: number) {
		return {
			interestRateBrackets: Array.from({ length: count }, (_, i) => ({
				id: `0:${from + i}`,
				collateral: { collIndex: 0 },
				rate: String((from + i) * 10 ** 15),
				totalDebt: String(E18) // 1 BOLD each
			}))
		};
	}

	beforeEach(() => {
		graphQuery.mockReset();
	});

	// A single first:1000 query silently dropped everything past the cap, which
	// under-reported branch debt and redemption risk with nothing on screen to
	// say numbers were missing
	it('follows the cursor until a page comes back short', async () => {
		graphQuery.mockResolvedValueOnce(page(1000, 0)).mockResolvedValueOnce(page(250, 1000));

		const brackets = await readInterestRateBrackets();

		expect(brackets).toHaveLength(1250);
		expect(graphQuery).toHaveBeenCalledTimes(2);
	});

	it('passes the last id of each page as the next cursor', async () => {
		graphQuery.mockResolvedValueOnce(page(1000, 0)).mockResolvedValueOnce(page(3, 1000));

		await readInterestRateBrackets();

		expect(graphQuery.mock.calls.map(([, variables]) => variables.lastId)).toEqual(['', '0:999']);
	});

	it('stops at one page when the first page is short', async () => {
		graphQuery.mockResolvedValueOnce(page(3, 0));

		await readInterestRateBrackets();

		expect(graphQuery).toHaveBeenCalledTimes(1);
	});

	it('stops after 100 pages when the subgraph keeps returning full ones', async () => {
		graphQuery.mockResolvedValue(page(1000, 0));

		await readInterestRateBrackets();

		expect(graphQuery).toHaveBeenCalledTimes(100);
	});

	it('says what was wrong with a malformed page instead of throwing a TypeError', async () => {
		graphQuery.mockResolvedValue({});

		await expect(readInterestRateBrackets()).rejects.toThrow('interestRateBrackets');
	});
});

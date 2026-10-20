import { graphQuery } from '#lib/internals/graphql/index.js';
import {
	INTEREST_RATE_BRACKETS_PAGE,
	BRACKETS_PAGE_SIZE,
	type InterestRateBracket,
	type InterestRateBracketsResponse
} from '#lib/internals/graphql/queries/stats.js';

// The subgraph buckets troves into interest-rate brackets 0.1% wide, keyed by
// the floored rate as an 18-decimal fraction (4.5% => 45000000000000000).
const BRACKET_STEP_WAD = 10n ** 15n; // 0.1% as an 18-decimal fraction
// Thousandths of a percent — small enough to stay exact in a double, unlike
// scaling a percent straight up to 1e18.
const MILLI_PERCENT_PER_BRACKET = 100;

/**
 * Fetch every interest-rate bracket carrying debt, following the cursor until
 * a page comes back short.
 *
 * A single `first: 1000` used to silently truncate: the query spans all three
 * branches, so once the protocol-wide bracket count passes the cap the
 * highest-rate brackets vanish for every branch at once — under-reporting
 * total debt, the debt-in-front that drives redemption risk, the debt-weighted
 * average rate, and the rate-distribution chart, with nothing on screen to say
 * numbers were missing.
 */
export async function readInterestRateBrackets(): Promise<InterestRateBracket[]> {
	const all: InterestRateBracket[] = [];
	let lastId = '';

	// Bounded so a subgraph that keeps returning full pages (an unstable
	// cursor, a schema change) can't spin forever. 100 pages is 100k brackets —
	// far past any real deployment.
	for (let page = 0; page < 100; page++) {
		const data = await graphQuery<InterestRateBracketsResponse>(INTEREST_RATE_BRACKETS_PAGE, {
			first: BRACKETS_PAGE_SIZE,
			lastId
		});
		const batch = data?.interestRateBrackets;
		if (!Array.isArray(batch)) {
			// A malformed page would otherwise blow up with an opaque TypeError
			// deep in the spread; say what actually went wrong instead.
			throw new Error('Subgraph returned no interestRateBrackets array');
		}
		all.push(...batch);
		const last = batch.at(-1);
		if (batch.length < BRACKETS_PAGE_SIZE || !last) break;
		lastId = last.id;
	}

	return all;
}

/**
 * Floor an annual rate (as a percent, e.g. 5.51) to the start of its bracket,
 * returned as an 18-decimal fraction (=> 55000000000000000 for 5.5%).
 */
function floorRateToBracket(interestRatePercent: number): bigint {
	if (!Number.isFinite(interestRatePercent) || interestRatePercent <= 0) return 0n;
	const milliPercent = Math.round(interestRatePercent * 1000);
	const bracketIndex = Math.floor(milliPercent / MILLI_PERCENT_PER_BRACKET);
	return BigInt(bracketIndex) * BRACKET_STEP_WAD;
}

/**
 * Redemption-risk inputs for a trove on a branch: the debt "in front" (in
 * lower interest-rate brackets, which redemptions consume first) and the
 * branch's total debt.
 *
 * The trove's rate is floored to its own bracket before comparing, and that
 * bracket is then excluded. Comparing brackets against the *exact* rate
 * instead counts the trove's entire own bracket as being in front whenever
 * the rate sits above the boundary — at 4.51% on the ETH branch that has
 * meant crediting the whole 4.50% bucket, roughly a third of branch debt,
 * which is easily enough to move the badge from high risk to low.
 *
 * Excluding the own bracket wholesale leaves the estimate conservative: the
 * portion of that bucket genuinely ahead of the trove goes uncounted, so
 * risk is overstated rather than understated. Splitting the bucket exactly
 * would need per-trove data the bracket index does not carry.
 *
 * @param branchId - Collateral branch index (0=ETH, 1=WSTETH, 2=RETH)
 * @param interestRatePercent - The trove's annual interest rate as a percent (e.g. 5.5)
 */
export function debtInFront(
	brackets: InterestRateBracket[],
	branchId: number,
	interestRatePercent: number
): { debtInFront: bigint; branchTotalDebt: bigint } {
	// Floor to the trove's own bracket using integer arithmetic. Doing this
	// in floating point misplaces boundary rates: 5.5 / 0.1 is 54.999…, so
	// Math.floor would drop a trove a whole bracket below its own.
	const flooredRate = floorRateToBracket(interestRatePercent);

	let debtInFront = 0n;
	let branchTotalDebt = 0n;
	for (const bracket of brackets) {
		if (bracket.collateral.collIndex !== branchId) continue;
		const debt = BigInt(bracket.totalDebt);
		branchTotalDebt += debt;
		// bracket.rate is an 18-decimal fraction (0.055 => 55000000000000000)
		if (BigInt(bracket.rate) < flooredRate) {
			debtInFront += debt;
		}
	}
	return { debtInFront, branchTotalDebt };
}

/**
 * Debt-weighted average interest rate for a branch, as a percent (e.g. 6.2),
 * or null when the branch has no debt. Used by the "(avg. x%)" one-click
 * helper on the interest-rate field.
 */
export function averageInterestRate(
	brackets: InterestRateBracket[],
	branchId: number
): number | null {
	let weightedRateTimesDebt = 0; // sum(rateFraction * debt)
	let totalDebt = 0n;
	for (const bracket of brackets) {
		if (bracket.collateral.collIndex !== branchId) continue;
		const debt = BigInt(bracket.totalDebt);
		if (debt === 0n) continue;
		const rateFraction = Number(bracket.rate) / 1e18; // 0.055
		weightedRateTimesDebt += rateFraction * Number(debt);
		totalDebt += debt;
	}
	if (totalDebt === 0n) return null;
	return (weightedRateTimesDebt / Number(totalDebt)) * 100;
}

/**
 * Interest-rate distribution for a branch: the debt in each rate bracket,
 * ascending by rate, for the distribution slider. Rates are percents. Empty
 * for a branch with no brackets (the caller renders nothing).
 */
export function rateChartData(
	brackets: InterestRateBracket[],
	branchId: number
): { rate: number; debt: bigint }[] {
	return brackets
		.filter((bracket) => bracket.collateral.collIndex === branchId)
		.map((bracket) => ({ rate: Number(bracket.rate) / 1e16, debt: BigInt(bracket.totalDebt) }))
		.sort((a, b) => a.rate - b.rate);
}

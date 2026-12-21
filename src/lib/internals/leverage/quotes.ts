// Quote system for leverage swaps using ExchangeHelpersV2

import { readContract, Web3TermsMovedError } from '#lib/web3state/index.js';
import { BaseError, ContractFunctionRevertedError } from 'viem';
import { wagmiConfig, getProtocolContract, getBranchContract } from '#lib/internals/web3/index.js';
import type { BranchId } from '#lib/types/index.js';
import {
	SLIPPAGE_TOLERANCE,
	DECIMAL_PRECISION,
	applySlippage
} from '#lib/internals/protocol/rules.js';
import { assertFlashLoanable } from './flashLoans.js';

/**
 * The exchange can't fill a swap this size. ExchangeHelpersV2 reverts when a
 * quote goes past what its pools can fill (on rETH, a flash loan of 50 rETH
 * was enough), and the swap itself would revert the same way on-chain.
 */
export class InsufficientLiquidityError extends Error {
	constructor(options?: ErrorOptions) {
		super('Not enough liquidity for this size.', options);
		this.name = 'InsufficientLiquidityError';
	}
}

/**
 * Read a quote, reporting a revert as InsufficientLiquidityError. Any other
 * failure (the RPC being down, say) is rethrown as it is, since telling the
 * user to shrink the position wouldn't help.
 */
async function readQuote(
	functionName: 'quoteExactInput' | 'quoteExactOutput',
	amount: bigint,
	collToBold: boolean,
	branchId: BranchId
): Promise<bigint> {
	const exchangeHelpers = getProtocolContract('ExchangeHelpersV2');
	const collToken = getBranchContract(branchId, 'CollToken');
	try {
		return await readContract(wagmiConfig, {
			...exchangeHelpers,
			functionName,
			args: [amount, collToBold, collToken.address]
		});
	} catch (error) {
		if (
			error instanceof BaseError &&
			error.walk((e) => e instanceof ContractFunctionRevertedError)
		) {
			throw new InsufficientLiquidityError({ cause: error });
		}
		throw error;
	}
}

/**
 * Quote the output amount for swapping a given input amount
 *
 * @param inputAmount - Amount to swap (in wei)
 * @param collToBold - If true, swap collateral → BOLD. If false, swap BOLD → collateral
 * @param branchId - The branch (collateral type) to use
 * @returns The output amount (in wei)
 */
async function quoteExactInput(
	inputAmount: bigint,
	collToBold: boolean,
	branchId: BranchId
): Promise<bigint> {
	return readQuote('quoteExactInput', inputAmount, collToBold, branchId);
}

/**
 * Quote the input amount needed to get a given output amount
 *
 * @param outputAmount - Desired output amount (in wei)
 * @param collToBold - If true, swap collateral → BOLD. If false, swap BOLD → collateral
 * @param branchId - The branch (collateral type) to use
 * @returns The input amount needed (in wei)
 */
export async function quoteExactOutput(
	outputAmount: bigint,
	collToBold: boolean,
	branchId: BranchId
): Promise<bigint> {
	return readQuote('quoteExactOutput', outputAmount, collToBold, branchId);
}

/**
 * What the exchange would pay now for `collateralAmount`: the way out of a
 * leveraged position, which holds no BOLD to repay its debt with and is left
 * by selling collateral (a lever down, a close from collateral). An open and a
 * lever up are quoted beside it: the two directions draw on different depth,
 * and a purchase near the oracle price says nothing of the sale (on
 * 2026-12-20 mainnet's rETH pool sold rETH 0.9% over the oracle and paid at
 * most 584 BOLD for any amount of it). 0 where the exchange can't fill the
 * sale at all.
 */
export async function quoteSaleBack(collateralAmount: bigint, branchId: BranchId): Promise<bigint> {
	try {
		return await quoteExactInput(collateralAmount, true, branchId);
	} catch (error) {
		if (error instanceof InsufficientLiquidityError) return 0n;
		throw error;
	}
}

// How far the exchange's price may have moved in the loan's favour between a
// quote and its sending, as a fraction: the bound the swap is sent with is then
// at most that much looser than the 0.05% it was quoted with
const QUOTE_DRIFT = 0.005;

/**
 * Refuse to send a swap once the exchange's price has moved well in the loan's
 * favour since it was quoted, as while a review was left open or the tab was
 * hidden. `bold` is the bound it is sent with: what a purchase spends, whatever
 * the collateral costs by then, or the least a sale may return. What lies
 * between it and the price is not the loan's: whoever orders the transactions
 * of the block can take it. A price that moved against the loan needs no
 * refusal here: the send's simulation reverts.
 */
export async function assertQuoteStands(
	{ sells, collateral, bold }: { sells: boolean; collateral: bigint; bold: bigint },
	branchId: BranchId
): Promise<void> {
	let now: bigint;
	try {
		now = sells
			? await quoteExactInput(collateral, true, branchId)
			: await quoteExactOutput(collateral, false, branchId);
	} catch (error) {
		// It can't be filled at all, which the simulation says as well
		if (error instanceof InsufficientLiquidityError) return;
		throw error;
	}
	const [more, less] = sells ? [now, bold] : [bold, now];
	if (more > applySlippage(less, QUOTE_DRIFT, true)) {
		throw new Web3TermsMovedError(
			`The exchange’s price has moved over ${QUOTE_DRIFT * 100}% in your favour since this swap was quoted, so the limit it was quoted with would no longer protect it.`
		);
	}
}

/**
 * Calculate price impact by comparing marginal vs bulk exchange rate
 *
 * @param inputAmount - Amount to swap
 * @param collToBold - Swap direction
 * @param branchId - The branch
 * @returns Price impact as a decimal (e.g., 0.01 = 1%), or null where there
 * is no small trade's rate to compare with: the amount is too small to take a
 * thousandth of, or the pool quotes nothing for that thousandth. The second is
 * a pool with nothing left to pay, where the impact is total: it read as 0%.
 */
export async function calculatePriceImpact(
	inputAmount: bigint,
	collToBold: boolean,
	branchId: BranchId
): Promise<number | null> {
	// The marginal amount: 1/1000 of the input
	const marginalInput = inputAmount / 1000n;
	if (marginalInput === 0n) return null;

	const outputAmount = await quoteExactInput(inputAmount, collToBold, branchId);
	const marginalOutput = await quoteExactInput(marginalInput, collToBold, branchId);
	if (marginalOutput === 0n) return null;

	const bulkRate = Number(outputAmount) / Number(inputAmount);
	const marginalRate = Number(marginalOutput) / Number(marginalInput);
	return (marginalRate - bulkRate) / marginalRate;
}

/**
 * Get the BOLD amount needed to buy a specific amount of collateral
 * Used for opening leveraged positions (we need X collateral, how much BOLD to borrow?)
 */
async function getBoldAmountForCollateral(
	collateralAmount: bigint,
	branchId: BranchId
): Promise<bigint> {
	// We want to output collateral, so collToBold = false (BOLD → Coll)
	const boldAmount = await quoteExactOutput(collateralAmount, false, branchId);

	// Add slippage buffer (we might need more BOLD)
	return applySlippage(boldAmount, SLIPPAGE_TOLERANCE, true);
}

/**
 * Get the BOLD amount received from selling collateral
 * Used for closing positions or leveraging down
 */
async function getBoldAmountFromCollateral(
	collateralAmount: bigint,
	branchId: BranchId
): Promise<bigint> {
	// We want to input collateral, so collToBold = true (Coll → BOLD)
	const boldAmount = await quoteExactInput(collateralAmount, true, branchId);

	// Apply slippage (we might receive less BOLD)
	return applySlippage(boldAmount, SLIPPAGE_TOLERANCE, false);
}

/**
 * A leverage factor as an 18-decimal bigint. The factor moves in steps of
 * 0.1, and `factor * 1e18` misses those (3.3 * 1e18 is 3299999999999999744),
 * so scale to 6 decimals in floating point, where they are exact.
 */
function leverageToBigInt(leverageFactor: number): bigint {
	return BigInt(Math.round(leverageFactor * 1e6)) * 10n ** 12n;
}

/**
 * Calculate leverage position parameters
 *
 * @param initialDeposit - User's initial collateral (in wei)
 * @param leverageFactor - Desired leverage (e.g., 2.0 for 2x)
 * @param branchId - The branch
 * @returns What opening a leveraged position takes, from a live DEX quote
 */
export async function calculateLeverageParams(
	initialDeposit: bigint,
	leverageFactor: number,
	branchId: BranchId
): Promise<{
	/** Collateral flash-loaned on top of the deposit */
	flashLoanAmount: bigint;
	/** BOLD borrowed to buy it back, slippage included: the trove's debt before the upfront fee */
	boldAmount: bigint;
	/** Deposit plus flash loan: the trove's collateral */
	totalDeposit: bigint;
	/** As a fraction, e.g. 0.01 = 1%; null where it can't be told (`calculatePriceImpact`) */
	priceImpact: number | null;
}> {
	// Calculate flash loan amount (additional collateral needed)
	const totalDeposit = (initialDeposit * leverageToBigInt(leverageFactor)) / DECIMAL_PRECISION;
	const flashLoanAmount = totalDeposit - initialDeposit;
	// Before the swap: no price makes a loan Balancer can't make
	await assertFlashLoanable(branchId, flashLoanAmount);

	// Get BOLD amount needed to buy the flash loan collateral (with slippage)
	const boldAmount = await getBoldAmountForCollateral(flashLoanAmount, branchId);

	// Calculate price impact
	const priceImpact = await calculatePriceImpact(boldAmount, false, branchId);

	return {
		flashLoanAmount,
		boldAmount,
		totalDeposit,
		priceImpact
	};
}

/**
 * Quote a lever up (borrow BOLD, buy collateral) or a lever down (sell
 * collateral, repay BOLD) of `flashLoanAmount` of collateral: the swap that
 * moves an open leveraged position by it
 */
export async function quoteLeverageChange(
	direction: 'up' | 'down',
	flashLoanAmount: bigint,
	branchId: BranchId
): Promise<{
	/**
	 * Lever up: the BOLD borrowed to buy the collateral, slippage included.
	 * Lever down: the least BOLD that selling it may return, slippage taken off.
	 * Either way, what the debt moves by in the worst case.
	 */
	boldAmount: bigint;
	/** As a fraction, e.g. 0.01 = 1%; null where it can't be told (`calculatePriceImpact`) */
	priceImpact: number | null;
}> {
	// Either way the zapper flash-loans the collateral moved
	await assertFlashLoanable(branchId, flashLoanAmount);
	if (direction === 'up') {
		const boldAmount = await getBoldAmountForCollateral(flashLoanAmount, branchId);
		const priceImpact = await calculatePriceImpact(boldAmount, false, branchId);
		return { boldAmount, priceImpact };
	}
	const boldAmount = await getBoldAmountFromCollateral(flashLoanAmount, branchId);
	const priceImpact = await calculatePriceImpact(flashLoanAmount, true, branchId);
	return { boldAmount, priceImpact };
}

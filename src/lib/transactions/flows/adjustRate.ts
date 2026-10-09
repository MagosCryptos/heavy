// Adjust Interest Rate flow

import { writeContract } from '@wagmi/core';
import { wagmiConfig, getBranchContract, CHAIN_CONFIG } from '#lib/web3/index.js';
import { getTroveOperationHints } from '../hints';
import { assertTroveOwner } from '../troveData';
import { predictAdjustInterestRateUpfrontFee, withFeeHeadroom } from '../fees';
import type { AdjustInterestRateRequest, TxStepDefinition, TxFlowLink } from '../types';

// Collateral symbols by branch index
const COLLATERAL_SYMBOLS = ['ETH', 'WSTETH', 'RETH'];

/**
 * Build steps for adjusting interest rate
 */
export async function getAdjustInterestRateSteps(
	request: AdjustInterestRateRequest
): Promise<TxStepDefinition[]> {
	await assertTroveOwner(request.branchId, BigInt(request.troveId), request.account);

	return [
		{
			id: 'adjustRate',
			label: 'Update Interest Rate',
			execute: async () => {
				return executeAdjustRate(request);
			}
		}
	];
}

/**
 * Execute the interest rate adjustment
 */
async function executeAdjustRate(request: AdjustInterestRateRequest): Promise<`0x${string}`> {
	const borrowerOps = getBranchContract(request.branchId, 'BorrowerOperations');
	const troveIdBn = BigInt(request.troveId);

	// Get hints for the new interest rate position
	const { upperHint, lowerHint } = await getTroveOperationHints(
		request.branchId,
		request.newInterestRate
	);

	// A rate change made within INTEREST_RATE_ADJ_COOLDOWN (7 days) of the
	// previous one is charged an upfront fee of roughly a week's interest on
	// the entire debt. The form shows the same prediction before the user
	// signs, so cap the transaction just above it rather than passing
	// maxUint256 — an uncapped call would let an unbounded fee through
	// whatever figure the user agreed to.
	const predictedFee = await predictAdjustInterestRateUpfrontFee(
		request.branchId,
		troveIdBn,
		request.newInterestRate
	);

	return writeContract(wagmiConfig, {
		...borrowerOps,
		// Pinned: see assertExecutionContext in context.svelte.ts
		chainId: CHAIN_CONFIG.id,
		account: request.account,
		functionName: 'adjustTroveInterestRate',
		args: [
			troveIdBn,
			request.newInterestRate,
			upperHint,
			lowerHint,
			withFeeHeadroom(predictedFee)
		]
	});
}

/**
 * Get flow definition for adjusting interest rate
 */
export function getAdjustInterestRateFlowDefinition(request: AdjustInterestRateRequest) {
	const collSymbol = COLLATERAL_SYMBOLS[request.branchId] || 'Collateral';

	return {
		title: 'Update Interest Rate',
		getSteps: () => getAdjustInterestRateSteps(request),
		getSuccessMessage: () => `Successfully updated interest rate on your ${collSymbol} position`,
		getBackLink: (): TxFlowLink => ({ path: 'loan/rate', label: 'Back to Rate' }),
		getSuccessLink: (): TxFlowLink => ({ path: '', label: 'View Dashboard' })
	};
}

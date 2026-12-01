// The RedemptionHelper simulation of a redemption, read from the chain.

import { simulateRead } from '#lib/web3state/index.js';
import { zeroAddress } from 'viem';
import { wagmiConfig, getProtocolContract } from '#lib/internals/web3/index.js';
import type { RedemptionSimulation } from '#lib/internals/protocol/rules.js';

/**
 * Simulate a redemption via RedemptionHelper.truncateRedemption.
 * The function mutates state, so it must run as an eth_call simulation;
 * the zero address lets it run without a connected wallet.
 */
export async function simulateRedemption(
	boldAmount: bigint,
	maxIterationsPerCollateral: number
): Promise<RedemptionSimulation> {
	const redemptionHelper = getProtocolContract('RedemptionHelper');

	const { result } = await simulateRead(wagmiConfig, {
		...redemptionHelper,
		functionName: 'truncateRedemption',
		args: [boldAmount, BigInt(maxIterationsPerCollateral)],
		account: zeroAddress
	});

	const [truncatedBold, feePct, redeemed] = result as unknown as [
		bigint,
		bigint,
		Array<{ bold: bigint; coll: bigint }>
	];

	return {
		truncatedBold,
		feePct,
		collRedeemed: redeemed.map(({ coll }) => coll)
	};
}

// The chain's time. A wait a contract measures (the cooldown of a loan's rate,
// the last day of an epoch) is over when a block says so, and this device's
// clock may be minutes away from it: a page that went by the device called a
// rate change free while the chain still charged for it.

import { multicall3Abi } from 'viem';
import { readContract } from '#lib/web3state/index.js';
import { MULTICALL3_ADDRESS, wagmiConfig } from './config.js';

/**
 * The time of the block the page reads at, in Unix seconds. Multicall3 says
 * it, which the reads of a tick go through, so it is the time of the very
 * state they show and takes no request of its own.
 */
export function readBlockTime(): Promise<bigint> {
	return readContract(wagmiConfig, {
		address: MULTICALL3_ADDRESS,
		abi: multicall3Abi,
		functionName: 'getCurrentBlockTimestamp'
	});
}

// A block as the web3state layer knows one: its number and its hash. The
// hash is made from the number, and from the branch for a test that has the
// chain reorganised: another block at the same number.
import type { Hex } from 'viem';
import { BLOCK_TIME_MS } from '#lib/utils/timing.js';

export function blockAt(number: bigint, branch = 0): { number: bigint; hash: Hex } {
	return { number, hash: `0x${branch.toString(16)}${number.toString(16).padStart(63, '0')}` };
}

/** That block as the head of the chain the tests read, as the layer is told of one (`chainHeadSeen`) */
export function headAt(number: bigint, branch = 0): { chainId: number; number: bigint; hash: Hex } {
	return { chainId: 1, ...blockAt(number, branch) };
}

/**
 * The head of a chain that moves on a block each block time, by the clock: a
 * mock of wagmi's `getBlock` for a test that drives a value read once a
 * block, which the layer reads again only for a new block
 */
export async function headByTheClock(): Promise<{ number: bigint; hash: Hex }> {
	return blockAt(BigInt(Math.floor(Date.now() / BLOCK_TIME_MS)));
}

/**
 * The head of a chain that has moved on a block each time it is asked for: a
 * stand-in for how the layer asks for one (`headOf`, `#lib/web3state/head.js`)
 * in a page test whose readers are replaced, so that nothing asks the chain
 * but the block clock, once a block time, which beats only for a new block
 */
export function headMovingOn(): () => Promise<{ number: bigint; hash: Hex }> {
	let number = 0n;
	return async () => blockAt(++number);
}

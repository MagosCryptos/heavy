// A block as the web3state layer knows one: its number and its hash. The
// hash is made from the number, and from the branch for a test that has the
// chain reorganised: another block at the same number.
import type { Hex } from 'viem';

export function blockAt(number: bigint, branch = 0): { number: bigint; hash: Hex } {
	return { number, hash: `0x${branch.toString(16)}${number.toString(16).padStart(63, '0')}` };
}

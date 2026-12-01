// The governance proxy that holds a user's staked LQTY. Governance deploys it
// as an EIP-1167 clone of UserProxy with CREATE2, salted with the user's
// address (UserProxyFactory and OpenZeppelin Clones in liquity/V2-gov). The
// LQTY approval goes to this address, so it can't come from the RPC alone: a
// lying RPC could name an address of its own and collect the approval. It is
// computed here and checked against the RPC's deriveUserProxyAddress.

import { CHAIN_CONFIG } from '#lib/internals/web3/env.js';
import { readContract } from '#lib/web3state/index.js';
import { concat, getContractAddress, isAddressEqual, keccak256, pad } from 'viem';
import type { Address } from '#lib/types/index.js';
import { wagmiConfig, getProtocolContract } from '#lib/internals/web3/index.js';

/**
 * Governance.userProxyImplementation(), an immutable, per chain. Mainnet's was
 * read on 2026-10-10 and checked: with it, the computed address matched
 * deriveUserProxyAddress for 40 stakers' deployed proxies.
 */
export const USER_PROXY_IMPLEMENTATIONS: Partial<Record<number, Address>> = {
	1: '0x65f9A98009Aecaa3fc8A3A83FEF44e2b6931A7b2'
};

export const USER_PROXY_MISMATCH_MESSAGE =
	"the RPC's governance proxy address doesn't match the one computed for this account";

/** The CREATE2 address of `user`'s clone of `implementation`, deployed by `governance` */
export function computeUserProxyAddress(
	governance: Address,
	implementation: Address,
	user: Address
): Address {
	const initCode = concat([
		'0x3d602d80600a3d3981f3363d3d373d3d3d363d73',
		implementation,
		'0x5af43d82803e903d91602b57fd5bf3'
	]);
	return getContractAddress({
		opcode: 'CREATE2',
		from: governance,
		salt: pad(user, { size: 32 }),
		bytecodeHash: keccak256(initCode)
	});
}

/**
 * The user's proxy address, computed locally and confirmed by the RPC. Throws
 * USER_PROXY_MISMATCH_MESSAGE if the two differ, so no step is built on it.
 * On a chain without a pinned implementation, the implementation is read from
 * the chain, which still catches an RPC that answers deriveUserProxyAddress
 * alone falsely.
 */
export async function readUserProxyAddress(user: Address): Promise<Address> {
	const governance = getProtocolContract('Governance');
	const [implementation, reported] = await Promise.all([
		USER_PROXY_IMPLEMENTATIONS[CHAIN_CONFIG.id] ??
			readContract(wagmiConfig, { ...governance, functionName: 'userProxyImplementation' }),
		readContract(wagmiConfig, {
			...governance,
			functionName: 'deriveUserProxyAddress',
			args: [user]
		})
	]);

	const computed = computeUserProxyAddress(governance.address, implementation, user);
	if (!isAddressEqual(computed, reported)) {
		throw new Error(USER_PROXY_MISMATCH_MESSAGE);
	}
	return computed;
}

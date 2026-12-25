// Whether an account signs its own transactions, read from its code: by the
// layer's own read of it (`getBytecode`, chain.ts), so at the block the other
// reads are made at, and once for a block however many steps of a flow ask

import type { Address } from './sharedPackages.js';
import { getBytecode } from './chain.js';

// An account delegating to a contract under EIP-7702 has code too: 0xef0100
// and the contract's address. It still signs its own transactions.
const DELEGATION_PREFIX = '0xef0100';
const DELEGATION_LENGTH = 2 + 2 * 23;

/**
 * Whether `address` signs with its own key: it has no code, or it is an EOA
 * delegating under EIP-7702. Not a multisig or another contract account, whose
 * gas its own service works out, and whose signature `ecrecover` doesn't
 * check. Throws when the code can't be read.
 */
export async function isPlainAccount({
	address,
	chainId
}: {
	address: Address;
	chainId?: number;
}): Promise<boolean> {
	const code = await getBytecode({ address, chainId });
	return (
		!code ||
		code === '0x' ||
		(code.startsWith(DELEGATION_PREFIX) && code.length === DELEGATION_LENGTH)
	);
}

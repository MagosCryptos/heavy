// EIP-2612 permits: an allowance signed in the wallet and spent by the same
// transaction that needs it, in place of an approval transaction

import { CHAIN_CONFIG } from '#lib/internals/web3/env.js';
import { signTypedData } from '@wagmi/core';
import { readContracts } from '#lib/web3state/index.js';
import { BaseError, parseSignature, size, type Hex } from 'viem';
import { Erc2612 } from '#lib/internals/abi/index.js';
import { readBlockTime, wagmiConfig } from '#lib/internals/web3/index.js';
// By module path, as write.ts does: the wallet's config signs
import { loadedWalletConfig } from '#lib/internals/web3/wallet/walletStack.js';
import type { Address } from '#lib/types/index.js';

/** How long a permit stays valid, from the block the app reads at: one day, as upstream. */
export const PERMIT_LIFETIME = 24n * 60n * 60n;

/**
 * How far that block's timestamp may be ahead of this device's clock
 * before it isn't believed (seconds). The RPC reports the block, so a
 * hostile one could name any time, and the deadline is built from it.
 */
export const MAX_BLOCK_LEAD = 10n * 60n;

/**
 * The EIP-712 typed data of a permit. The domain is the one LQTY's
 * domainSeparator() hashes: its name, version "1", the chain and the token.
 */
export function permitTypedData(permit: {
	token: Address;
	name: string;
	owner: Address;
	spender: Address;
	value: bigint;
	nonce: bigint;
	deadline: bigint;
}) {
	return {
		domain: {
			name: permit.name,
			version: '1',
			chainId: CHAIN_CONFIG.id,
			verifyingContract: permit.token
		},
		types: {
			Permit: [
				{ name: 'owner', type: 'address' },
				{ name: 'spender', type: 'address' },
				{ name: 'value', type: 'uint256' },
				{ name: 'nonce', type: 'uint256' },
				{ name: 'deadline', type: 'uint256' }
			]
		},
		primaryType: 'Permit',
		message: {
			owner: permit.owner,
			spender: permit.spender,
			value: permit.value,
			nonce: permit.nonce,
			deadline: permit.deadline
		}
	} as const;
}

// Accounts whose wallet couldn't sign a permit the token accepts. Their
// next flow approves in a transaction instead.
const unsigned = new Set<string>();

/** Whether a recipe should ask this account's wallet for a permit. */
export function walletSignsPermits(account: Address): boolean {
	return !unsigned.has(account.toLowerCase());
}

// A wallet that has no eth_signTypedData_v4
function isUnsupportedMethod(error: unknown): boolean {
	const code = (error as { code?: unknown }).code;
	return code === 4200 || code === -32601 || code === -32004;
}

function unavailable(account: Address, name: string): Error {
	unsigned.add(account.toLowerCase());
	return new Error(
		`Your wallet can't sign a permit ${name} accepts. Close this and start over: you'll approve ${name} in a transaction instead.`
	);
}

/**
 * Ask the wallet to sign a permit letting `spender` take `value` of `token`
 * from `account`. The token's name and the account's nonce come from the
 * chain; the deadline is a day after the block they are read at, or after this device's
 * clock when the block claims to be more than ten minutes ahead of it.
 *
 * Refuses a signature that isn't 65 bytes: a smart wallet answers with an
 * ERC-1271 or ERC-6492 signature, and a permit checked with ecrecover never
 * accepts it. The account is then remembered, so the next flow approves in a
 * transaction.
 *
 * Returns the signed part of the permit, as a contract's PermitParams takes it.
 */
export async function signPermit({
	account,
	token,
	spender,
	value
}: {
	account: Address;
	token: Address;
	spender: Address;
	value: bigint;
}): Promise<{ deadline: bigint; v: number; r: Hex; s: Hex }> {
	// The chain's time and the token's own figures, of one block and in one
	// request (Multicall3 says the time)
	const [blockTime, [name, nonce]] = await Promise.all([
		readBlockTime(),
		readContracts({
			allowFailure: false,
			contracts: [
				{ address: token, abi: Erc2612, functionName: 'name' },
				{ address: token, abi: Erc2612, functionName: 'nonces', args: [account] }
			]
		})
	]);
	const now = BigInt(Math.floor(Date.now() / 1000));
	const deadline = (blockTime > now + MAX_BLOCK_LEAD ? now : blockTime) + PERMIT_LIFETIME;

	let signature: Hex;
	try {
		signature = await signTypedData(loadedWalletConfig() ?? wagmiConfig, {
			account,
			...permitTypedData({ token, name, owner: account, spender, value, nonce, deadline })
		});
	} catch (error) {
		if (error instanceof BaseError && error.walk(isUnsupportedMethod)) {
			throw unavailable(account, name);
		}
		throw error;
	}
	if (size(signature) !== 65) throw unavailable(account, name);

	const { r, s, yParity } = parseSignature(signature);
	return { deadline, v: 27 + yParity, r, s };
}

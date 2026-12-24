// A recipe's test stubs the contract getters (placeholder addresses) and hands
// each step a `writeContract` of its own. The stubs used to hand back
// `abi: []`, so a recipe could name a function the contract doesn't have, or
// pass the wrong arguments, and only `bun run check` would notice. These two
// helpers close that: the getters return the app's real ABIs, and the
// `writeContract` a step is handed encodes every call against the ABI it was
// given, as viem would before the wallet prompt.

import { vi } from 'vitest';
import { encodeFunctionData, type Abi } from 'viem';
import type { Address } from '#lib/types/index.js';
import type { WriteContract } from '#lib/web3state/index.js';
import {
	branchAbis,
	protocolAbis,
	type BranchContractName,
	type ProtocolContractName
} from '#lib/internals/web3/abis.js';

/** The real ABI of the contract the app's getters would return for `contractName` */
export function realAbi(contractName: string): Abi | readonly unknown[] {
	const abi =
		branchAbis[contractName as BranchContractName] ??
		protocolAbis[contractName as ProtocolContractName];
	if (!abi) throw new Error(`No ABI for "${contractName}"`);
	return abi;
}

interface WriteParameters {
	abi: Abi | readonly unknown[];
	functionName: string;
	args?: readonly unknown[];
}

// What `vi.fn()` is typed as (`ReturnType<typeof vi.fn>`) isn't callable as
// far as the compiler can tell, so the wrappers take any function
type Callable = Function;

function encoded(parameters: WriteParameters): void {
	encodeFunctionData(parameters as Parameters<typeof encodeFunctionData>[0]);
}

/**
 * A `writeContract` for a test to hand a step's `send` in place of the one a
 * transaction would hand it (`step.send(standInWriteContract(record))`): each
 * call is first encoded against its own ABI, so a wrong function name, a wrong
 * number of arguments or an argument of the wrong type fails as it would in
 * the app, and `record` is not reached; then `record` is called with what the
 * step asked for, and what it answers is the wallet's answer.
 */
export function standInWriteContract(record: Callable): WriteContract {
	return (async (parameters: WriteParameters, options?: { minGasHeadroom?: bigint }) => {
		encoded(parameters);
		// The options (the gas headroom) reach `record` only when given, so a
		// test that reads a call's arguments sees one per call
		return options === undefined ? record(parameters) : record(parameters, options);
	}) as WriteContract;
}

/**
 * A placeholder address for a contract, valid for encoding (a flow passes
 * one to `approve` as the spender) and readable back: the bytes are the
 * label, `contractAddress('BorrowerOperations', 0)` being
 * "BorrowerOperations0" in hex.
 */
export function contractAddress(contractName: string, branchId?: number): Address {
	const label = `${contractName}${branchId ?? ''}`;
	if (label.length > 20) throw new Error(`"${label}" does not fit in an address`);
	return `0x${Buffer.from(label).toString('hex').padStart(40, '0')}`;
}

/**
 * `getBranchContract` and `getProtocolContract` for a `#lib/internals/web3/index.js`
 * mock: placeholder addresses, the real ABIs. Spread the result into the
 * mock: `...placeholderContracts()`.
 */
export function placeholderContracts() {
	return {
		getBranchContract: vi.fn((branchId: number, contractName: string) => ({
			address: contractAddress(contractName, branchId),
			abi: realAbi(contractName)
		})),
		getProtocolContract: vi.fn((contractName: string) => ({
			address: contractAddress(contractName),
			abi: realAbi(contractName)
		}))
	};
}

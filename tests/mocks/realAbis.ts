// The flow tests stub the contract getters (placeholder addresses) and
// `writeContract`. The stubs used to hand back `abi: []`, so a flow could name
// a function the contract doesn't have, or pass the wrong arguments, and only
// `bun run check` would notice. These two helpers close that: the getters
// return the app's real ABIs, and the mocked write encodes every call against
// the ABI it was given, as viem would before the wallet prompt.

import { vi } from 'vitest';
import { encodeFunctionData, type Abi } from 'viem';
import type { Address } from '#lib/types/index.js';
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
 * Wrap a stand-in for the layer's `writeContract` so each call is first encoded against its own
 * ABI. A wrong function name, a wrong number of arguments or an argument of
 * the wrong type throws, as it would in the app, and `send` is not reached.
 */
export function encodingLayerWrite(send: Callable) {
	return (parameters: WriteParameters, options?: { minGasHeadroom?: bigint }): unknown => {
		encoded(parameters);
		// The options (the gas headroom) reach `send` only when given, so a
		// test that reads a call's arguments sees one per call
		return options === undefined ? send(parameters) : send(parameters, options);
	};
}

/** The same for a mocked wagmi `writeContract`, which the layer's hands the call to */
export function encodingWrite(write: Callable) {
	return (config: unknown, parameters: WriteParameters): unknown => {
		encoded(parameters);
		return write(config, parameters);
	};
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

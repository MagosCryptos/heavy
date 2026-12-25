// viem's actions as the layer asks them of a chain's client. viem's own
// actions reach one another through the client (`getAction`: `multicall` asks
// the client for its `readContract`, which asks it for its `call`), so that a
// client made with an action of its own (`client.extend`) is asked that one.
// The layer asks the same way, and here alone: no other file takes an action
// of viem's (tests/unit/architecture/web3stateBoundary.test.ts), so no read
// of the layer goes past a client's own action by being called directly.
//
// Each has viem's signature, and the name says whose action it is: the
// client's (`clientReadContract(client, parameters)`).

import {
	getAction,
	viemEstimateGas,
	viemGetBalance,
	viemGetBlock,
	viemGetBlockNumber,
	viemGetCode,
	viemGetTransaction,
	viemGetTransactionCount,
	viemGetTransactionReceipt,
	viemMulticall,
	viemReadContract,
	viemSimulateContract,
	viemWaitForTransactionReceipt,
	type Client
} from './sharedPackages.js';

/**
 * `action` as `client` has it: the client's own of that name where it has
 * one, viem's otherwise. `name` is viem's name of the action, which a built
 * app's minified function no longer says
 */
// The one cast: what comes back is called as `action` is, with its generics
function ofClient<Action extends (client: any, parameters: any) => unknown>(
	action: Action,
	name: string
): Action {
	return ((client: Client, parameters: unknown) =>
		getAction(client, action, name)(parameters)) as Action;
}

export const clientEstimateGas = ofClient(viemEstimateGas, 'estimateGas');
export const clientGetBalance = ofClient(viemGetBalance, 'getBalance');
export const clientGetBlock = ofClient(viemGetBlock, 'getBlock');
export const clientGetBlockNumber = ofClient(viemGetBlockNumber, 'getBlockNumber');
export const clientGetCode = ofClient(viemGetCode, 'getCode');
export const clientGetTransaction = ofClient(viemGetTransaction, 'getTransaction');
export const clientGetTransactionCount = ofClient(viemGetTransactionCount, 'getTransactionCount');
export const clientGetTransactionReceipt = ofClient(
	viemGetTransactionReceipt,
	'getTransactionReceipt'
);
export const clientMulticall = ofClient(viemMulticall, 'multicall');
export const clientReadContract = ofClient(viemReadContract, 'readContract');
export const clientSimulateContract = ofClient(viemSimulateContract, 'simulateContract');
export const clientWaitForTransactionReceipt = ofClient(
	viemWaitForTransactionReceipt,
	'waitForTransactionReceipt'
);

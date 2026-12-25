// The packages the layer shares with the app that uses it, and everything it
// takes from each: this file is the one place of the layer that imports a
// package, and every other file takes these names from here
// (tests/unit/architecture/web3stateBoundary.test.ts). They are what the
// package the layer becomes declares as peer dependencies, so that it runs
// the app's copies: of two copies of viem, no error of one is an `instanceof`
// the other's, and of two of wagmi the config the app tells is not the
// layer's `Config`. One more name is an edit here, and one nothing uses any
// longer fails the same test. Until 2026-12-25 thirteen files imported the
// packages by name and a table in that test was the list.
//
// A function of wagmi's or of viem's actions is handed on under the package's
// name (`wagmiWriteContract`, `viemGetBalance`): the layer's own reads have
// viem's names too. Svelte's runes are the compiler's and are no import.

// --- svelte: to wait for what Svelte has queued, to read without tracking,
// and to tell which reaction is running
export { flushSync, getAbortSignal, tick, untrack } from 'svelte';

// --- viem: to tell a revert from a failure and a node's words from a call's,
// to encode the call a gas estimate is of, and to say which function of its
// ABI a call is
export {
	BaseError,
	ContractFunctionRevertedError,
	InternalRpcError,
	encodeFunctionData,
	getAbiItem
} from 'viem';
export type {
	Abi,
	AbiParameter,
	Account,
	Address,
	Chain,
	Client,
	ContractFunctionArgs,
	ContractFunctionName,
	ContractFunctionParameters,
	GetBalanceParameters,
	GetCodeParameters,
	GetCodeReturnType,
	Hash,
	Hex,
	MulticallParameters,
	MulticallReturnType,
	ReadContractParameters,
	ReadContractReturnType,
	SimulateContractParameters,
	SimulateContractReturnType,
	// viem's words for what took a transaction's place, which two of a
	// transaction's reasons are
	ReplacementReason,
	TransactionReceipt
} from 'viem';

// --- viem's actions, through the chain's client: every read of the chain,
// the simulation and the gas estimate before a send, and the wait for a
// receipt. The client is the one the app's wagmi config holds for the chain
// (`clientOf`, config.ts), which is all the layer takes from wagmi to read
export {
	estimateGas as viemEstimateGas,
	getBalance as viemGetBalance,
	getBlock as viemGetBlock,
	getBlockNumber as viemGetBlockNumber,
	getCode as viemGetCode,
	getTransaction as viemGetTransaction,
	getTransactionCount as viemGetTransactionCount,
	getTransactionReceipt as viemGetTransactionReceipt,
	multicall as viemMulticall,
	readContract as viemReadContract,
	simulateContract as viemSimulateContract,
	waitForTransactionReceipt as viemWaitForTransactionReceipt
} from 'viem/actions';

// --- viem's utils: how viem's own actions ask a client for an action, the
// client's own first (clientActions.ts, the one file that takes the actions
// above)
export { getAction } from 'viem/utils';

// --- wagmi: how the wallet is asked (the write goes through the connector
// its config holds), and its own errors for a wallet that can't sign what it
// is asked to, which the layer refuses with: the ones wagmi's write would
// throw a moment later, so the app is handed one class either way
export {
	ConnectorAccountNotFoundError,
	ConnectorChainMismatchError,
	ConnectorNotConnectedError,
	writeContract as wagmiWriteContract
} from '@wagmi/core';
// The config the app tells the layer is wagmi's, and the write a step is
// handed takes wagmi's shape: these two are what of wagmi's types is in what
// the layer's index exports. The reads take and hand back viem's
export type { Config, WriteContractParameters } from '@wagmi/core';

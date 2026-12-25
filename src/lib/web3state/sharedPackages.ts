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
// name (`wagmiGetBalance`, `viemGetBalance`): the two packages have functions
// of one name, and the layer's own reads have wagmi's names too. Svelte's
// runes are the compiler's and are no import.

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
	Address,
	ContractFunctionArgs,
	ContractFunctionName,
	ContractFunctionParameters,
	Hash,
	Hex,
	// viem's words for what took a transaction's place, which two of a
	// transaction's reasons are
	ReplacementReason,
	TransactionReceipt
} from 'viem';

// --- viem's actions, through the chain's client itself, where wagmi's own
// drops a block's hash, merges calls its own way or throws for a mined revert
export {
	getBalance as viemGetBalance,
	getCode as viemGetCode,
	getTransactionCount as viemGetTransactionCount,
	multicall as viemMulticall,
	waitForTransactionReceipt as viemWaitForTransactionReceipt
} from 'viem/actions';

// --- wagmi: how the chain is reached through the config the app tells, and
// how the wallet is asked. The three errors are wagmi's own for a wallet that
// can't sign what it is asked to, which the layer refuses with: the ones
// wagmi's write would throw a moment later, so the app is handed one class
// either way
export {
	ConnectorAccountNotFoundError,
	ConnectorChainMismatchError,
	ConnectorNotConnectedError,
	estimateGas as wagmiEstimateGas,
	getBalance as wagmiGetBalance,
	getBlock as wagmiGetBlock,
	getBlockNumber as wagmiGetBlockNumber,
	getBytecode as wagmiGetBytecode,
	getClient as wagmiGetClient,
	getTransaction as wagmiGetTransaction,
	getTransactionCount as wagmiGetTransactionCount,
	getTransactionReceipt as wagmiGetTransactionReceipt,
	readContract as wagmiReadContract,
	readContracts as wagmiReadContracts,
	simulateContract as wagmiSimulateContract,
	writeContract as wagmiWriteContract
} from '@wagmi/core';
// The types of wagmi's are in what the layer's index exports: the reads and
// the write take and hand back wagmi's shapes, and `configure` its `Config`,
// so a major version of wagmi is one of the layer's
export type {
	Config,
	GetBalanceParameters,
	GetBalanceReturnType,
	GetBytecodeParameters,
	GetBytecodeReturnType,
	ReadContractParameters,
	ReadContractReturnType,
	ReadContractsParameters,
	ReadContractsReturnType,
	SimulateContractParameters,
	SimulateContractReturnType,
	WriteContractParameters
} from '@wagmi/core';

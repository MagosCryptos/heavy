// Each contract's ABI by the name getBranchContract and getProtocolContract
// take. Apart from env.ts so that tests can read the ABIs without the build's
// addresses.

import { erc20Abi } from 'viem';

import {
	ActivePool,
	BorrowerOperations,
	CollateralRegistry,
	CollSurplusPool,
	Governance,
	HintHelpers,
	IExchangeHelpersV2,
	LeverageLSTZapper,
	LeverageWETHZapper,
	LqtyStaking,
	LqtyToken,
	MultiTroveGetter,
	PriceFeed,
	RedemptionHelper,
	SortedTroves,
	StabilityPool,
	TroveManager,
	TroveNFT
} from '#lib/internals/abi/index.js';

// Branch contract ABIs
export const branchAbis = {
	ActivePool,
	BorrowerOperations,
	CollSurplusPool,
	LeverageLSTZapper,
	LeverageWETHZapper,
	PriceFeed,
	SortedTroves,
	StabilityPool,
	TroveManager,
	TroveNFT,
	CollToken: erc20Abi
} as const;

// Protocol contract ABIs
export const protocolAbis = {
	BoldToken: erc20Abi,
	CollateralRegistry,
	ExchangeHelpersV2: IExchangeHelpersV2,
	Governance,
	HintHelpers,
	LqtyStaking,
	LqtyToken,
	MultiTroveGetter,
	RedemptionHelper,
	Weth: erc20Abi
} as const;

export type BranchContractName = keyof typeof branchAbis;
export type ProtocolContractName = keyof typeof protocolAbis;

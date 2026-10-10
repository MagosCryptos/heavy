import type { Address } from 'viem';

export type { Address };

export type BranchId = 0 | 1 | 2;
export type CollateralSymbol = 'ETH' | 'WSTETH' | 'RETH';

export interface BranchContracts {
	ACTIVE_POOL: Address;
	BORROWER_OPERATIONS: Address;
	COLL_SURPLUS_POOL: Address;
	COLL_TOKEN: Address;
	DEFAULT_POOL: Address;
	LEVERAGE_ZAPPER: Address;
	PRICE_FEED: Address;
	SORTED_TROVES: Address;
	STABILITY_POOL: Address;
	TROVE_MANAGER: Address;
	TROVE_NFT: Address;
}

export interface Branch {
	id: BranchId;
	symbol: CollateralSymbol;
	name: string;
	contracts: BranchContracts;
}

export interface ProtocolContracts {
	BOLD_TOKEN: Address;
	COLLATERAL_REGISTRY: Address;
	EXCHANGE_HELPERS_V2: Address;
	GOVERNANCE: Address;
	HINT_HELPERS: Address;
	LQTY_STAKING: Address;
	LQTY_TOKEN: Address;
	MULTI_TROVE_GETTER: Address;
	REDEMPTION_HELPER: Address;
	WETH: Address;
}

export interface ChainConfig {
	id: number;
	name: string;
	rpcUrl: string;
	blockExplorer?: {
		name: string;
		url: string;
	};
	currency: {
		name: string;
		symbol: string;
		decimals: number;
	};
}

// Position types
export interface EarnPosition {
	branchId: BranchId;
	symbol: CollateralSymbol;
	/** Compounded deposit — what the user can actually withdraw */
	deposit: bigint;
	/**
	 * The recorded `deposits[user].initialValue`, which is NOT the same as
	 * `deposit`: liquidations compound the deposit down and it can round to zero
	 * while this stays positive. The StabilityPool entrypoints gate on THIS —
	 * withdrawFromSP requires it non-zero, claimAllCollGains requires it zero —
	 * so any choice between them must read this, not the compounded value.
	 */
	initialDeposit: bigint;
	collGain: bigint;
	yieldGain: bigint;
}

export interface LoanPosition {
	branchId: BranchId;
	symbol: CollateralSymbol;
	troveId: bigint;
	collateral: bigint;
	debt: bigint;
	interestRate: bigint;
}

export interface StakePosition {
	stakedLqty: bigint;
	unclaimedBold: bigint;
	unclaimedEth: bigint;
}

export interface PoolStats {
	branchId: BranchId;
	symbol: CollateralSymbol;
	totalDeposits: bigint;
	collBalance: bigint;
	// Entire branch debt (BorrowerOperations.getEntireBranchDebt); null when
	// the read failed — a 0n default would false-flag the branch as
	// redemption-shielded (0n >= 0n)
	branchDebt: bigint | null;
}

// Batch delegation types
export interface InterestRateChangeConstraints {
	minInterestRate: bigint;
	maxInterestRate: bigint;
	minInterestRateChangePeriod: bigint; // seconds between rate changes
}

export interface Delegate {
	id: string;
	address: Address;
	name: string;
	interestRate: bigint;
	fee: number; // Management fee as decimal (e.g., 0.01 = 1%)
	boldAmount: bigint; // Total BOLD managed
	constraints: InterestRateChangeConstraints;
}

export interface KnownDelegate {
	address: Address;
	name: string;
	description?: string;
	website?: string;
	branches: BranchId[]; // Which branches this delegate operates on
}

// Governance types
export type Vote = 'for' | 'against';

export interface VoteAllocation {
	vote: Vote | null;
	value: bigint; // Voting power allocated (LQTY amount)
	percentage: number; // As decimal (0.5 = 50%)
}

export type VoteAllocations = Record<Address, VoteAllocation>;

export type InitiativeStatus =
	'nonexistent' | 'warmup' | 'skip' | 'claimable' | 'claimed' | 'unregisterable' | 'disabled';

export interface Initiative {
	address: Address;
	name: string;
	group?: string;
	url?: string;
	// Initiatives can be unregistered via governance; unregistered ones stay
	// visible only while the user has votes on them
	registered: boolean;
	isBribeInitiative: boolean;
	bribeToken?: Address;
}

export interface InitiativeState {
	address: Address;
	status: InitiativeStatus;
	lastEpochClaim: bigint;
	claimableAmount: bigint;
}

export interface InitiativeVoteTotals {
	address: Address;
	voteLQTY: bigint;
	voteOffset: bigint;
	vetoLQTY: bigint;
	vetoOffset: bigint;
}

export interface InitiativeBribe {
	address: Address;
	boldAmount: bigint;
	tokenAmount: bigint;
	tokenAddress?: Address;
	tokenSymbol?: string;
}

export interface UserAllocation {
	initiative: Address;
	voteLQTY: bigint;
	voteOffset: bigint;
	vetoLQTY: bigint;
	vetoOffset: bigint;
}

export interface GovernanceUserState {
	unallocatedLQTY: bigint;
	unallocatedOffset: bigint;
	allocatedLQTY: bigint;
	allocatedOffset: bigint;
	stakedLQTY: bigint;
	stakedOffset: bigint;
	allocations: UserAllocation[];
}

export type GovernancePeriod = 'voting' | 'cutoff';

export interface GovernanceState {
	epoch: bigint;
	epochStart: bigint;
	epochEnd: bigint;
	period: GovernancePeriod;
	countedVoteLQTY: bigint;
	countedVoteOffset: bigint;
	secondsLeft: number;
	daysLeft: number;
}

export interface KnownInitiative {
	address: Address;
	name: string;
	group?: string;
	url?: string;
}

// Liquity Stats API types
export interface BranchStats {
	collActive: bigint | null;
	collDefault: bigint | null;
	collPrice: bigint | null;
	spDeposits: bigint | null;
	interestAccrual1y: bigint | null;
	interestPending: bigint | null;
	batchManagementFeesPending: bigint | null;
	debtPending: bigint | null;
	debt: bigint | null;
	interestRateAvg: bigint | null;
	collValue: bigint | null;
	spApy: bigint | null;
	spApyAvg1d: bigint | null;
	spApyAvg7d: bigint | null;
	valueLocked: bigint | null;
}

export interface BoldYieldSource {
	asset: string;
	weeklyApr: bigint | null;
	tvl: bigint | null;
	link: string;
	protocol: string;
}

export interface VaultStats {
	protocol: string;
	asset: string;
	link: string;
	weeklyApr: bigint | null;
	totalApr: string;
	tvl: bigint | null;
}

export interface LiquityStats {
	totalBoldSupply: bigint | null;
	totalDebtPending: bigint | null;
	totalCollValue: bigint | null;
	totalSpDeposits: bigint | null;
	totalValueLocked: bigint | null;
	maxSpApy: bigint | null;
	branch: Record<CollateralSymbol, BranchStats>;
	prices: Record<string, bigint | null>;
	boldYield: BoldYieldSource[];
	sBOLD: VaultStats | null;
	yBOLD: VaultStats | null;
}

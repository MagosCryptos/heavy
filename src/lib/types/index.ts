import type { Address } from 'viem';

export type { Address };

export type BranchId = 0 | 1 | 2;

/**
 * A kind of data, in the words the web3state layer is told (`src/app.d.ts`). A
 * flow names the ones its transactions change (`invalidates`), and a value
 * too costly to read again after every transaction names the ones that
 * change it (`invalidatedBy`); every other value is read again after any.
 */
export type DataTag =
	/** The wallet's token balances */
	| 'balances'
	/** The connected account's loans: their figures, and what they are owed */
	| 'loans'
	/** Figures of a whole branch: stability pool deposits, debt, TCR, trove counts */
	| 'branches'
	/** The account's stability pool deposits */
	| 'earn'
	/** The account's LQTY stake, its votes, and the rewards and bribes it can claim */
	| 'stake'
	/** The account's sBOLD position and the vault's figures */
	| 'sbold'
	/** The account's positions on V2-Legacy */
	| 'legacy'
	/**
	 * The terms a quote-bound step is built from: the leverage forms' swap
	 * quotes, the redemption's simulation, a shut-down branch's redeemable
	 * troves, the bribes a scan found. No flow of the app changes them: the
	 * market does, or other voters, and a step built from them that reverts in
	 * its simulation says it has. The flow drops them then (`drop`), and what
	 * holds them (`droppedBy: 'quotes'`) shows none until fresh ones land, so
	 * the modal's "Start again" finds fresh ones
	 */
	| 'quotes';
export type CollateralSymbol = 'ETH' | 'WSTETH' | 'RETH';

export interface Branch {
	id: BranchId;
	symbol: CollateralSymbol;
	name: string;
	contracts: {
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
	};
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

// Mirrors the subgraph's TroveStatus enum exactly (schema.graphql). These are
// NOT the contract's Status names — the contract distinguishes closedByOwner /
// closedByLiquidation / zombie, while the subgraph collapses closures and marks
// any redemption, partial or full, as `redeemed`. Named after the contract's,
// a partially redeemed loan would match no status and never be shown.
export type TroveStatus = 'active' | 'closed' | 'liquidated' | 'redeemed';

/** The health of a position a form is about to open or change; null while it can't be judged */
export type LoanStatus = 'healthy' | 'at-risk' | 'liquidatable' | 'underwater' | null;

/**
 * A loan as the app shows it: the subgraph's record of a trove, with what the
 * chain says laid over it (live.ts). Raw 18-decimal bigints.
 */
export interface Loan {
	id: string;
	troveId: string;
	collateralIndex: BranchId;
	collateralSymbol: string;
	status: TroveStatus;
	deposit: bigint;
	debt: bigint;
	interestRate: bigint;
	interestRatePercent: number;
	isInBatch: boolean;
	batchManager: string | null;
	createdAt: Date;
	updatedAt: Date;
	mightBeLeveraged: boolean;
	/**
	 * True when the on-chain TroveManager reports status `zombie` (4) — a
	 * redemption pushed the debt under MIN_DEBT. Zombie troves reject
	 * `adjustTrove` and `adjustTroveInterestRate`; they must go through
	 * `adjustZombieTrove`. null until the live read lands.
	 */
	isZombie: boolean | null;
	/**
	 * Unix seconds of the trove's last interest-rate change, from
	 * TroveManager.getLatestTroveData. A further change within
	 * INTEREST_RATE_ADJ_COOLDOWN of it is charged an upfront fee, so the rate
	 * form needs this to say whether a change is free. The subgraph does not
	 * index it — null until the live read lands.
	 */
	lastInterestRateAdjTime: bigint | null;
	/**
	 * Where `debt`, `deposit` and the rate come from, for a trove that still
	 * exists. 'indexed': the subgraph's, which lag the chain (interest accrues
	 * and redistributions land with no event), so they understate the debt;
	 * no on-chain read has landed for this trove. 'live': TroveManager's, as
	 * of the last refresh. 'failed': the last refresh failed for this trove,
	 * so the figures are from an earlier read, or the subgraph's. Anything
	 * that sizes or checks a transaction from them needs 'live'.
	 */
	figures: 'indexed' | 'live' | 'failed';
	/**
	 * The redemptions since the owner last changed the loan, as upstream
	 * shows them on a redeemed loan; null when there were none or the
	 * subgraph didn't say.
	 */
	redemptions: {
		count: number;
		/** The owner's last change to the loan, which the count starts from */
		since: Date;
		/** Debt they repaid, and the collateral they took for it */
		debt: bigint;
		coll: bigint;
	} | null;
}

export interface PoolStats {
	branchId: BranchId;
	symbol: CollateralSymbol;
	totalDeposits: bigint;
	// Entire branch debt (BorrowerOperations.getEntireBranchDebt)
	branchDebt: bigint;
}

// Batch delegation types
export interface Delegate {
	address: Address;
	name: string;
	interestRate: bigint;
	fee: number; // Management fee as decimal (e.g., 0.01 = 1%)
	boldAmount: bigint; // Total BOLD managed
	constraints: {
		minInterestRate: bigint;
		maxInterestRate: bigint;
		minInterestRateChangePeriod: bigint; // seconds between rate changes
	};
}

// Governance types
export type Vote = 'for' | 'against';

export type VoteAllocations = Record<
	Address,
	{
		vote: Vote | null;
		value: bigint; // Voting power allocated (LQTY amount)
		basisPoints: number; // Share of the stake as an integer, 0 to 10000 (5000 = 50%)
	}
>;

export type InitiativeStatus =
	'nonexistent' | 'warmup' | 'skip' | 'claimable' | 'claimed' | 'unregisterable' | 'disabled';

export interface Initiative {
	address: Address;
	name: string;
	group?: string;
	url?: string;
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

/** The token an initiative bribes in beside BOLD, as the token itself tells it */
export interface BribeToken {
	tokenAddress?: Address;
	tokenSymbol?: string;
	/** Null when the token doesn't say: what an amount of it comes to is then unknown */
	tokenDecimals: number | null;
}

export interface InitiativeBribe extends BribeToken {
	address: Address;
	boldAmount: bigint;
	tokenAmount: bigint;
}

export interface UserAllocation {
	initiative: Address;
	voteLQTY: bigint;
	voteOffset: bigint;
	vetoLQTY: bigint;
	vetoOffset: bigint;
}

// LQTY put behind one initiative: for it, or against it
export interface InitiativeAllocation {
	initiative: Address;
	vote: Vote;
	// Raw LQTY (18 decimals); an allocation of 0 is left out of the call
	amount: bigint;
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

// The period (voting or cutoff) isn't part of it: it changes with the clock,
// so governance.period derives it from epochStart
export interface GovernanceState {
	epoch: bigint;
	epochStart: bigint;
	/** The last second Governance takes a new or larger upvote, a day before the epoch ends */
	cutoffStart: bigint;
	epochEnd: bigint;
	countedVoteLQTY: bigint;
	countedVoteOffset: bigint;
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

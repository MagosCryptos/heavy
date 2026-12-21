// Trove data utilities
// Fetch latest trove data including accrued interest from TroveManager

import { readContract, readContracts } from '#lib/web3state/index.js';
import { zeroAddress } from 'viem';
import { wagmiConfig, getBranchContract } from '#lib/internals/web3/index.js';
import type { Address, BranchId } from '#lib/types/index.js';

/**
 * Latest trove data from TroveManager.getLatestTroveData
 */
export interface LatestTroveData {
	entireDebt: bigint;
	entireColl: bigint;
	redistBoldDebtGain: bigint;
	redistCollGain: bigint;
	accruedInterest: bigint;
	recordedDebt: bigint;
	annualInterestRate: bigint;
	weightedRecordedDebt: bigint;
	accruedBatchManagementFee: bigint;
	lastInterestRateAdjTime: bigint;
}

/**
 * A batch's current annual interest rate (TroveManager.getLatestBatchData).
 * The manager moves it within the batch's range, so a trove joining the batch
 * is inserted at this rate, not at either end of the range.
 */
export async function getBatchInterestRate(
	branchId: BranchId,
	batchManager: Address
): Promise<bigint> {
	const batch = await readContract(wagmiConfig, {
		...getBranchContract(branchId, 'TroveManager'),
		functionName: 'getLatestBatchData',
		args: [batchManager]
	});
	return batch.annualInterestRate;
}

/**
 * Get the latest trove data including accrued interest
 * This provides real-time debt information including interest that has accrued since last update
 */
export async function getLatestTroveData(
	branchId: BranchId,
	troveId: bigint
): Promise<LatestTroveData> {
	const troveManager = getBranchContract(branchId, 'TroveManager');

	const result = await readContract(wagmiConfig, {
		...troveManager,
		functionName: 'getLatestTroveData',
		args: [troveId]
	});

	// The result is a tuple matching LatestTroveData structure
	return {
		entireDebt: result.entireDebt,
		entireColl: result.entireColl,
		redistBoldDebtGain: result.redistBoldDebtGain,
		redistCollGain: result.redistCollGain,
		accruedInterest: result.accruedInterest,
		recordedDebt: result.recordedDebt,
		annualInterestRate: result.annualInterestRate,
		weightedRecordedDebt: result.weightedRecordedDebt,
		accruedBatchManagementFee: result.accruedBatchManagementFee,
		lastInterestRateAdjTime: result.lastInterestRateAdjTime
	};
}

/**
 * TroveManager.Status enum (ITroveManager.sol):
 *   0 nonExistent, 1 active, 2 closedByOwner, 3 closedByLiquidation, 4 zombie
 */
export const TROVE_STATUS_ACTIVE = 1;
export const TROVE_STATUS_CLOSED_BY_OWNER = 2;
export const TROVE_STATUS_CLOSED_BY_LIQUIDATION = 3;
export const TROVE_STATUS_ZOMBIE = 4;

/** A trove's TroveManager.Status, as the number above. */
export async function getTroveStatus(branchId: BranchId, troveId: bigint): Promise<number> {
	const troveManager = getBranchContract(branchId, 'TroveManager');

	const status = await readContract(wagmiConfig, {
		...troveManager,
		functionName: 'getTroveStatus',
		args: [troveId]
	});

	return Number(status);
}

/**
 * Whether a trove is in the on-chain `zombie` state.
 *
 * A redemption that takes a trove's debt under MIN_DEBT leaves it zombie. In
 * that state BorrowerOperations.adjustTrove and adjustTroveInterestRate both
 * revert (`_requireTroveIsActive`); only adjustZombieTrove works. The subgraph
 * has no zombie state at all, so this can only come from the chain.
 */
export async function getTroveIsZombie(branchId: BranchId, troveId: bigint): Promise<boolean> {
	return (await getTroveStatus(branchId, troveId)) === TROVE_STATUS_ZOMBIE;
}

/**
 * The account that owns a trove, from TroveNFT.ownerOf.
 */
async function getTroveOwner(branchId: BranchId, troveId: bigint): Promise<Address> {
	const troveNFT = getBranchContract(branchId, 'TroveNFT');

	return (await readContract(wagmiConfig, {
		...troveNFT,
		functionName: 'ownerOf',
		args: [troveId]
	})) as Address;
}

/**
 * The batch manager a trove is delegated to, or null when it manages its own
 * rate.
 *
 * The subgraph indexes this from events, so it stays stale until the join or
 * removal is indexed — and the rate form picks its submit path from it
 * (removeFromBatch reverts for a trove not in a batch, and adjustTroveInterest-
 * Rate reverts for one that is). BorrowerOperations is the live answer.
 *
 * Lowercased, as the subgraph and the delegates state object report it, so the value
 * compares the same whichever source supplied it.
 */
export async function getTroveBatchManager(
	branchId: BranchId,
	troveId: bigint
): Promise<string | null> {
	const borrowerOperations = getBranchContract(branchId, 'BorrowerOperations');

	const manager = (await readContract(wagmiConfig, {
		...borrowerOperations,
		functionName: 'interestBatchManagerOf',
		args: [troveId]
	})) as string;

	return manager && manager !== zeroAddress ? manager.toLowerCase() : null;
}

/** Thrown by assertTroveOwner; startError.ts renders it without its prefix. */
export const TROVE_NOT_OWNED_MESSAGE = 'this loan belongs to a different account';

/**
 * Refuse to build a flow whose troveId does not belong to the signing account.
 *
 * Every trove flow pairs an account with a troveId taken from whatever the page
 * is displaying, and neither the contracts nor the signer re-check that pairing:
 * anyone may add collateral to a trove, or repay it, whose owner named no add
 * manager (AddRemoveManagers._requireSenderIsOwnerOrAddManager; a zapper keeps
 * its own record of whom the owner named), and this app opens troves naming
 * none. So a stale trove on screen — an account switch mid-load, a bookmarked
 * deep link, a restored tab — turns into a transaction that succeeds and funds
 * someone else's position.
 *
 * The troves a page shows are read for the account connected, so this should
 * never fire; it is the backstop that makes "the displayed trove is yours" true
 * at the point where it starts costing money rather than at the point where it
 * was rendered.
 */
export async function assertTroveOwner(
	branchId: BranchId,
	troveId: bigint,
	account: Address
): Promise<void> {
	const owner = await getTroveOwner(branchId, troveId);

	if (owner.toLowerCase() !== account.toLowerCase()) {
		throw new Error(TROVE_NOT_OWNED_MESSAGE);
	}
}

const isAddress = (one: Address, other: Address) => one.toLowerCase() === other.toLowerCase();

/**
 * Whether a zapper may act as the payout side of a trove.
 *
 * Zapper calls that pay anything out (withdrawing collateral, borrowing,
 * closing, levering) require the zapper to be the trove's BorrowerOperations
 * remove manager (AddRemoveManagers) and its receiver
 * (BaseZapper._requireZapperIsReceiver). A zapper sets itself as both on the
 * troves it opens; a trove opened directly on BorrowerOperations, by a Safe or
 * a script for instance, has neither.
 */
export async function isZapperTroveReceiver(
	branchId: BranchId,
	troveId: bigint,
	zapper: Address
): Promise<boolean> {
	const borrowerOps = getBranchContract(branchId, 'BorrowerOperations');
	const [manager, receiver] = (await readContract(wagmiConfig, {
		...borrowerOps,
		functionName: 'removeManagerReceiverOf',
		args: [troveId]
	})) as readonly [Address, Address];
	return isAddress(manager, zapper) && isAddress(receiver, zapper);
}

/**
 * Whether a zapper may add collateral to a trove, or repay it.
 *
 * BorrowerOperations takes that from anyone while the trove names no add
 * manager. Once it names one, only that manager, the remove manager and the
 * owner may (AddRemoveManagers._requireSenderIsOwnerOrAddManager), and a zapper
 * is not the owner, whoever called it.
 */
export async function mayZapperPayIn(
	branchId: BranchId,
	troveId: bigint,
	zapper: Address
): Promise<boolean> {
	const borrowerOps = getBranchContract(branchId, 'BorrowerOperations');
	const [addManager, [removeManager]] = await readContracts(wagmiConfig, {
		allowFailure: false,
		contracts: [
			{ ...borrowerOps, functionName: 'addManagerOf', args: [troveId] },
			{ ...borrowerOps, functionName: 'removeManagerReceiverOf', args: [troveId] }
		]
	});
	return (
		isAddress(addManager, zeroAddress) ||
		isAddress(addManager, zapper) ||
		isAddress(removeManager, zapper)
	);
}

export const NOT_ZAPPER_RECEIVER_LEVERAGE_MESSAGE =
	"this loan wasn't opened through the app's zapper, so leverage changes aren't available for it. Use Update Loan to change it directly";

export const NOT_ZAPPER_RECEIVER_CLOSE_MESSAGE =
	"this loan wasn't opened through the app's zapper, so it can't be closed from its collateral. Repay with BOLD from your wallet instead";

export const NOT_ZAPPER_RECEIVER_ADD_AND_BORROW_MESSAGE =
	"this loan wasn't opened through the app's ETH zapper, so adding ETH and borrowing can't happen in one transaction. Add the ETH first, then borrow in a second change";

export const ZAPPER_MAY_NOT_PAY_IN_MESSAGE =
	'this loan takes collateral only from its owner and the add manager it names, and the app adds ETH through its zapper, which is neither. Repaying BOLD on its own still works. To add ETH here, take that manager off the loan first';

// Closing a legacy loan: which way it can be closed, and why it can't be. Pure;
// the positions themselves are read in positions.ts.

import { isAddressEqual, zeroAddress } from 'viem';
import { LEGACY, type LegacyBranchId } from '../../../config/legacy.js';
import { formatAmount } from '#lib/utils/format.js';
import type { Address } from '#lib/types/index.js';

/**
 * How a legacy trove can be closed, if at all:
 * - zapper: through the zapper it was opened with, its remove manager and
 *   receiver, which pays the collateral out as ETH (or the LST plus ETH)
 * - borrowerOperations: directly, since it has no remove manager
 * - unknownManager: its remove manager is a contract this app doesn't know
 *   (decision P2: refused)
 * - lastTrove: the protocol won't close a branch's last trove until the
 *   branch shuts down (the TCR check or OnlyOneTroveLeft reverts)
 */
type LegacyCloseRoute =
	| { kind: 'zapper'; zapper: Address }
	| { kind: 'borrowerOperations' }
	| { kind: 'unknownManager'; manager: Address }
	| { kind: 'lastTrove' };

export interface LegacyTrove {
	branchId: LegacyBranchId;
	troveId: bigint;
	debt: bigint;
	coll: bigint;
	/** TroveManager status: 1 active, 4 zombie */
	status: number;
	close: LegacyCloseRoute;
}

/** The zappers a trove on this legacy branch may have been opened through */
function legacyZappers(branchId: LegacyBranchId): Address[] {
	const branch = LEGACY.BRANCHES[branchId];
	return [branch.LEVERAGE_ZAPPER, ...branch.OTHER_ZAPPERS];
}

/** See LegacyCloseRoute */
export function legacyCloseRoute(
	branchId: LegacyBranchId,
	branch: { troveCount: bigint; shutDown: boolean },
	removeManager: Address,
	receiver: Address
): LegacyCloseRoute {
	if (!branch.shutDown && branch.troveCount <= 1n) return { kind: 'lastTrove' };
	if (isAddressEqual(removeManager, zeroAddress)) return { kind: 'borrowerOperations' };
	const zapper = legacyZappers(branchId).find(
		(z) => isAddressEqual(z, removeManager) && isAddressEqual(z, receiver)
	);
	return zapper ? { kind: 'zapper', zapper } : { kind: 'unknownManager', manager: removeManager };
}

/** A whole-sentence reason a legacy flow won't start, shown as it is */
export class LegacyRefusal extends Error {}

/** Why a legacy trove can't be closed from here, or null when it can */
export function legacyCloseBlocker(
	trove: Pick<LegacyTrove, 'branchId' | 'debt' | 'close'>,
	boldBalance: bigint
): string | null {
	switch (trove.close.kind) {
		case 'lastTrove':
			return `This is the last loan on the legacy ${LEGACY.BRANCHES[trove.branchId].name} branch. The protocol doesn't close a branch's last loan unless the branch has shut down.`;
		case 'unknownManager':
			return 'This loan was opened through a contract this app doesn\u2019t know, so it can\u2019t close it.';
	}
	if (boldBalance < trove.debt) {
		return `Closing it repays ${formatAmount(trove.debt)} legacy BOLD, and this account has ${formatAmount(boldBalance)}.`;
	}
	return null;
}

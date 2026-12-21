// What the /loan routes decide from the URL, the account's troves and what is
// known of the loan: which loan to show, whether to look a linked one up, how
// to show it, and which tabs it has. The layout (745 lines) held all of it
// among its markup, with none of it tested.

import { isLiveTroveStatus } from '#lib/internals/protocol/rules.js';
import type { Address, Loan, TroveStatus } from '#lib/types/index.js';
import type { LoanMode } from '#lib/utils/loanMode.js';

/**
 * The loan a /loan link names. Dashboard links say ?coll=<branch>&trove=<troveId>;
 * older ones ?id=<composite subgraph id>; /loan alone names none.
 */
export interface LoanLink {
	coll: string | null;
	trove: string | null;
	id: string | null;
}

export function loanLinkOf(search: { get(name: string): string | null }): LoanLink {
	return { coll: search.get('coll'), trove: search.get('trove'), id: search.get('id') };
}

/** The link names a loan by branch and trove id, the form the dashboard links with */
export function namesLoanByTrove(link: LoanLink): boolean {
	return link.coll !== null && link.trove !== null;
}

/**
 * The loan to show: the one the link names, or, naming none, the first open
 * one. The list is sorted by last update, so its first entry can be a loan
 * that was just liquidated, or one just closed that the subgraph still lists.
 * Null when the link names a loan the list lacks.
 */
export function selectLoan(troves: readonly Loan[], link: LoanLink): Loan | null {
	if (link.coll !== null && link.trove !== null) {
		const branch = Number(link.coll);
		return troves.find((t) => t.collateralIndex === branch && t.troveId === link.trove) ?? null;
	}
	if (link.id) {
		return troves.find((t) => t.id === link.id) ?? null;
	}
	return troves.find((t) => isLiveTroveStatus(t.status)) ?? null;
}

/** What a lookup of the linked loan is known by: the loan, and the account it is looked up for */
export function linkedLoanKey(account: Address | undefined, link: LoanLink): string | null {
	return account && link.coll !== null && link.trove !== null
		? `${account}:${link.coll}:${link.trove}`
		: null;
}

/**
 * The linked loan to look up by its id, or null: one the account's list lacks
 * once it is read, or one the chain says has closed, which the list is about
 * to lose. The subgraph lists no loan its owner closed (closing burns its
 * NFT), nor another account's, and the chain's own listing can miss one the
 * account holds. Once per loan and account.
 */
export function linkedLoanToLookUp(state: {
	account: Address | undefined;
	/** The list is being read, first or again */
	reading: boolean;
	/** The loan the link selected from the list, if it did */
	selected: Loan | null;
	link: LoanLink;
	/** The key of the last loan looked up, so a loan is looked up once */
	lastKey: string | null;
}): { key: string; troveId: string } | null {
	const key = linkedLoanKey(state.account, state.link);
	const troveId = state.link.trove;
	if (key === null || troveId === null || key === state.lastKey) return null;
	if (state.selected ? state.selected.status !== 'closed' : state.reading) return null;
	return { key, troveId };
}

/** The mode chosen for this loan, else the one remembered in this browser, else the subgraph's guess from how it was opened */
export function loanModeFor(
	chosen: LoanMode | undefined,
	remembered: LoanMode | null,
	mightBeLeveraged: boolean
): LoanMode {
	return chosen ?? remembered ?? (mightBeLeveraged ? 'multiply' : 'borrow');
}

type LoanTab = 'colldebt' | 'rate' | 'leverage' | 'close';

export const TAB_LABELS: Record<LoanTab, string> = {
	colldebt: 'Update Loan',
	rate: 'Interest Rate',
	leverage: 'Leverage',
	close: 'Close Loan'
};

/** The tab a path is on: paths end in a slash, so it is the last non-empty segment */
export function loanTabOf(pathname: string): string {
	return pathname.split('/').filter(Boolean).pop() || 'colldebt';
}

/** The browser's tab title: each tab is its own page, whether or not this loan has the tab */
export function loanTabTitle(tab: string): string {
	// Own keys only: a path segment like "constructor" is no tab
	return Object.hasOwn(TAB_LABELS, tab)
		? `${TAB_LABELS[tab as LoanTab]} - Manage Loan`
		: 'Manage Loan';
}

/**
 * The tabs a loan has. Leverage only for one the zapper can lever, and not a
 * zombie: a redemption that took its debt under the minimum makes the protocol
 * treat it as inactive, and both lever directions adjust the trove under the
 * flash loan, which reverts until the debt is restored.
 */
export function loanTabs(leverable: boolean | null, isZombie: boolean): LoanTab[] {
	return [
		'colldebt',
		'rate',
		...(leverable === true && !isZombie ? (['leverage'] as const) : []),
		'close'
	];
}

/**
 * The tab /loan opens on. A multiply position opens on Leverage, once the
 * zapper is known to be able to lever it; null while that isn't known.
 */
export function defaultLoanTab(loan: {
	mode: LoanMode;
	isZombie: boolean;
	leverable: boolean | null;
	/** The read of whether the zapper can lever it failed */
	leverableFailed: boolean;
}): 'colldebt' | 'leverage' | null {
	if (loan.mode !== 'multiply' || loan.isZombie) return 'colldebt';
	if (loan.leverable === true) return 'leverage';
	if (loan.leverable === false || loan.leverableFailed) return 'colldebt';
	return null;
}

/** Why a loan named by a link is no longer open (closed, liquidated), or null while it is still a live loan */
export function closedStatus(trove: Pick<Loan, 'status'> | null | undefined): TroveStatus | null {
	return trove && !isLiveTroveStatus(trove.status) ? trove.status : null;
}

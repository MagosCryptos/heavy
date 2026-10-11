// How a loan is shown: as a BOLD loan or as a Multiply position. The switch
// is display only, as upstream's is: it sends nothing, and the chain doesn't
// know the difference. The choice is remembered per loan, in this browser.

export type LoanMode = 'borrow' | 'multiply';

const KEY_PREFIX = 'heavy:loan-mode:';

function storageKey(branchId: number, troveId: string): string {
	return `${KEY_PREFIX}${branchId}:${troveId}`;
}

/** The mode last chosen for this loan in this browser, or null */
export function readLoanMode(branchId: number, troveId: string): LoanMode | null {
	try {
		const value = localStorage.getItem(storageKey(branchId, troveId));
		return value === 'borrow' || value === 'multiply' ? value : null;
	} catch {
		return null;
	}
}

export function writeLoanMode(branchId: number, troveId: string, mode: LoanMode): void {
	try {
		localStorage.setItem(storageKey(branchId, troveId), mode);
	} catch {
		// Storage blocked (a private window, say): the choice lasts this visit
	}
}

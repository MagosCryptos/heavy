import { describe, it, expect } from 'vitest';
import type { Loan } from '#lib/types/index.js';
import {
	loanLinkOf,
	namesLoanByTrove,
	selectLoan,
	linkedLoanToLookUp,
	loanModeFor,
	loanTabOf,
	loanTabTitle,
	loanTabs,
	defaultLoanTab,
	closedStatus,
	TAB_LABELS,
	type LoanLink
} from '#lib/state/loans/loanRoute.js';

/**
 * What the /loan routes decide (backlog N46). The layout made these choices
 * inline, and none of them had a test: which loan a link opens, when a
 * linked loan is looked up, how it is shown, which tabs it has.
 */

const WAD = 10n ** 18n;

function trove(overrides: Partial<Loan>): Loan {
	return {
		id: '0:1',
		troveId: '1',
		collateralIndex: 0,
		collateralSymbol: 'ETH',
		status: 'active',
		deposit: 10n * WAD,
		debt: 10_000n * WAD,
		interestRate: 55_000000000000000n,
		interestRatePercent: 5.5,
		isInBatch: false,
		batchManager: null,
		createdAt: new Date(0),
		updatedAt: new Date(0),
		mightBeLeveraged: false,
		isZombie: false,
		lastInterestRateAdjTime: 0n,
		figures: 'live',
		redemptions: null,
		...overrides
	};
}

const none: LoanLink = { coll: null, trove: null, id: null };

describe('loanLinkOf', () => {
	it('reads the branch and the trove id of a dashboard link', () => {
		expect(loanLinkOf(new URLSearchParams('?coll=1&trove=77'))).toEqual({
			coll: '1',
			trove: '77',
			id: null
		});
	});

	it('reads the composite id of an older link', () => {
		expect(loanLinkOf(new URLSearchParams('?id=2:99'))).toEqual({
			coll: null,
			trove: null,
			id: '2:99'
		});
	});

	it('reads nothing from /loan alone', () => {
		expect(loanLinkOf(new URLSearchParams(''))).toEqual(none);
	});
});

describe('namesLoanByTrove', () => {
	it('is true when both the branch and the trove are named', () => {
		expect(namesLoanByTrove({ coll: '0', trove: '5', id: null })).toBe(true);
	});

	it('is false when either is missing', () => {
		expect(namesLoanByTrove({ coll: '0', trove: null, id: null })).toBe(false);
		expect(namesLoanByTrove({ coll: null, trove: '5', id: null })).toBe(false);
		expect(namesLoanByTrove(none)).toBe(false);
	});

	// Branch 0 is a branch: "0" is not an absence
	it('is true for branch 0', () => {
		expect(namesLoanByTrove({ coll: '0', trove: '0', id: null })).toBe(true);
	});
});

describe('selectLoan', () => {
	const closed = trove({ id: '0:1', troveId: '1', status: 'closed' });
	const liquidated = trove({ id: '0:2', troveId: '2', status: 'liquidated' });
	const open = trove({ id: '0:3', troveId: '3' });
	const otherBranch = trove({
		id: '1:3',
		troveId: '3',
		collateralIndex: 1,
		collateralSymbol: 'WSTETH'
	});
	const all = [closed, liquidated, open, otherBranch];

	it('is the first open loan when the link names none, past the closed ones', () => {
		expect(selectLoan(all, none)).toBe(open);
	});

	it('is nothing when the account has no open loan and the link names none', () => {
		expect(selectLoan([closed, liquidated], none)).toBe(null);
		expect(selectLoan([], none)).toBe(null);
	});

	describe('a link that names the branch and the trove', () => {
		it('is that loan', () => {
			expect(selectLoan(all, { coll: '1', trove: '3', id: null })).toBe(otherBranch);
			expect(selectLoan(all, { coll: '0', trove: '3', id: null })).toBe(open);
		});

		// The same trove id on another branch is another loan, and branch 0 is a branch
		it('is the one on that branch, not another with the same trove id', () => {
			expect(selectLoan([otherBranch, open], { coll: '0', trove: '3', id: null })).toBe(open);
		});

		it('is that loan even when it is closed, so that the page can say so', () => {
			expect(selectLoan(all, { coll: '0', trove: '1', id: null })).toBe(closed);
		});

		it('is nothing for a loan the list lacks, not the first open one', () => {
			expect(selectLoan(all, { coll: '0', trove: '404', id: null })).toBe(null);
			expect(selectLoan(all, { coll: 'x', trove: '3', id: null })).toBe(null);
		});

		it('wins over an id', () => {
			expect(selectLoan(all, { coll: '1', trove: '3', id: '0:3' })).toBe(otherBranch);
		});
	});

	describe('a link that names the composite id', () => {
		it('is that loan, closed or not', () => {
			expect(selectLoan(all, { coll: null, trove: null, id: '1:3' })).toBe(otherBranch);
			expect(selectLoan(all, { coll: null, trove: null, id: '0:2' })).toBe(liquidated);
		});

		it('is nothing for a loan the list lacks', () => {
			expect(selectLoan(all, { coll: null, trove: null, id: '9:9' })).toBe(null);
		});

		it('is used when only half of a branch-and-trove link is given', () => {
			expect(selectLoan(all, { coll: '0', trove: null, id: '1:3' })).toBe(otherBranch);
		});
	});
});

describe('linkedLoanToLookUp', () => {
	const state = {
		account: '0xAb' as const,
		reading: false,
		selected: null,
		link: { coll: '1', trove: '77', id: null },
		lastKey: null
	};

	it('is the loan the link names, when the account’s list lacks it', () => {
		expect(linkedLoanToLookUp(state)).toEqual({ key: '0xAb:1:77', troveId: '77' });
	});

	it('is nothing with no account connected', () => {
		expect(linkedLoanToLookUp({ ...state, account: undefined })).toBe(null);
	});

	// The chain says so first; the subgraph then lists it no more, and a page
	// that asked only then would show its spinner in between
	it('is a loan the chain says has closed, before the list has lost it', () => {
		const closed = trove({ status: 'closed' });
		expect(linkedLoanToLookUp({ ...state, selected: closed, reading: true })).toEqual({
			key: '0xAb:1:77',
			troveId: '77'
		});
	});

	it('is nothing while the list is being read', () => {
		expect(linkedLoanToLookUp({ ...state, reading: true })).toBe(null);
	});

	// A liquidated loan stays in its former owner's list, for what is left to claim
	it('is nothing when the list has the loan, open or liquidated', () => {
		expect(linkedLoanToLookUp({ ...state, selected: trove({}) })).toBe(null);
		expect(linkedLoanToLookUp({ ...state, selected: trove({ status: 'liquidated' }) })).toBe(null);
	});

	it('is nothing unless the link names both the branch and the trove', () => {
		expect(linkedLoanToLookUp({ ...state, link: { coll: '1', trove: null, id: null } })).toBe(null);
		expect(linkedLoanToLookUp({ ...state, link: { coll: null, trove: '77', id: null } })).toBe(
			null
		);
		expect(linkedLoanToLookUp({ ...state, link: { coll: null, trove: null, id: '1:77' } })).toBe(
			null
		);
	});

	it('is branch 0’s loan too', () => {
		expect(linkedLoanToLookUp({ ...state, link: { coll: '0', trove: '5', id: null } })).toEqual({
			key: '0xAb:0:5',
			troveId: '5'
		});
	});

	it('is nothing for a loan already looked up, and the next one when the link or the account changes', () => {
		expect(linkedLoanToLookUp({ ...state, lastKey: '0xAb:1:77' })).toBe(null);
		for (const lastKey of ['0xAb:1:78', '0xCd:1:77'])
			expect(linkedLoanToLookUp({ ...state, lastKey })).toEqual({
				key: '0xAb:1:77',
				troveId: '77'
			});
	});
});

describe('loanModeFor', () => {
	it('is the choice made for this loan, over everything else', () => {
		expect(loanModeFor('borrow', 'multiply', true)).toBe('borrow');
		expect(loanModeFor('multiply', 'borrow', false)).toBe('multiply');
	});

	it('is the one remembered in this browser, when none was chosen this visit', () => {
		expect(loanModeFor(undefined, 'borrow', true)).toBe('borrow');
		expect(loanModeFor(undefined, 'multiply', false)).toBe('multiply');
	});

	it('is the subgraph’s guess from how the loan was opened, when nothing is chosen or remembered', () => {
		expect(loanModeFor(undefined, null, true)).toBe('multiply');
		expect(loanModeFor(undefined, null, false)).toBe('borrow');
	});
});

describe('the tabs', () => {
	it('are named for the last path segment, which ends in a slash', () => {
		expect(loanTabOf('/loan/rate/')).toBe('rate');
		expect(loanTabOf('/ipfs/bafy/loan/close/')).toBe('close');
		expect(loanTabOf('/loan/leverage')).toBe('leverage');
	});

	it('are Update Loan when the path names none', () => {
		expect(loanTabOf('/')).toBe('colldebt');
		expect(loanTabOf('')).toBe('colldebt');
	});

	it('title the browser’s tab, each its own page', () => {
		expect(loanTabTitle('colldebt')).toBe('Update Loan - Manage Loan');
		expect(loanTabTitle('rate')).toBe('Interest Rate - Manage Loan');
		expect(loanTabTitle('leverage')).toBe('Leverage - Manage Loan');
		expect(loanTabTitle('close')).toBe('Close Loan - Manage Loan');
	});

	it('title a path that is no tab as the page alone', () => {
		expect(loanTabTitle('loan')).toBe('Manage Loan');
		expect(loanTabTitle('toString')).toBe('Manage Loan');
	});

	it('have a label each', () => {
		expect(Object.keys(TAB_LABELS)).toEqual(['colldebt', 'rate', 'leverage', 'close']);
	});

	describe('of a loan', () => {
		it('are Update, Rate and Close, with Leverage only for one the zapper can lever', () => {
			expect(loanTabs(true, false)).toEqual(['colldebt', 'rate', 'leverage', 'close']);
			expect(loanTabs(false, false)).toEqual(['colldebt', 'rate', 'close']);
			expect(loanTabs(null, false)).toEqual(['colldebt', 'rate', 'close']);
		});

		it('leave Leverage out for a zombie, which the protocol treats as inactive', () => {
			expect(loanTabs(true, true)).toEqual(['colldebt', 'rate', 'close']);
		});
	});
});

describe('defaultLoanTab', () => {
	const loan = {
		mode: 'multiply' as const,
		isZombie: false,
		leverable: true as boolean | null,
		leverableFailed: false
	};

	it('is Leverage for a multiply position the zapper can lever', () => {
		expect(defaultLoanTab(loan)).toBe('leverage');
	});

	it('is Update Loan for a borrow loan, leverable or not', () => {
		expect(defaultLoanTab({ ...loan, mode: 'borrow' })).toBe('colldebt');
		expect(defaultLoanTab({ ...loan, mode: 'borrow', leverable: null })).toBe('colldebt');
	});

	it('is Update Loan for a zombie, which cannot be levered', () => {
		expect(defaultLoanTab({ ...loan, isZombie: true })).toBe('colldebt');
	});

	it('is Update Loan for a multiply position the zapper cannot lever', () => {
		expect(defaultLoanTab({ ...loan, leverable: false })).toBe('colldebt');
	});

	it('is Update Loan when it could not be found out whether the zapper can lever it', () => {
		expect(defaultLoanTab({ ...loan, leverable: null, leverableFailed: true })).toBe('colldebt');
	});

	// The loan opens on a tab once it is known which, not on one it will leave
	it('is not known while it is still being found out', () => {
		expect(defaultLoanTab({ ...loan, leverable: null })).toBe(null);
	});
});

describe('closedStatus', () => {
	it('says why a loan a link names is over, and nothing while it is open', () => {
		expect(closedStatus(trove({ status: 'closed' }))).toBe('closed');
		expect(closedStatus(trove({ status: 'liquidated' }))).toBe('liquidated');
		expect(closedStatus(trove({ status: 'active' }))).toBeNull();
		// Redeemed is partial: the loan lives on
		expect(closedStatus(trove({ status: 'redeemed' }))).toBeNull();
		expect(closedStatus(null)).toBeNull();
	});
});

// The /loan layout's model: which of the account's loans the link names, the
// loan as the tabs and the layout's card show it, whether the leverage zapper
// can lever it, how it is shown, which tab opens first, and what a closed or
// liquidated loan still offers. The layout kept all of it among its markup and
// gives it to its tabs as their context. Create it while the layout
// initialises, as the effects and DerivedResources inside need.

import { untrack } from 'svelte';
import { prices, protocolStats, shutdown, troves, wallet } from '#lib/stores/index.js';
import type { Address, BranchId, CollateralSymbol } from '#lib/types/index.js';
import type { ClaimCollateralSurplusRequest } from '#lib/transactions/types.js';
import { readLoanMode, writeLoanMode, type LoanMode } from '#lib/utils/loanMode.js';
import { isWethBranch } from '../facts/deployment.js';
import { leveragedPosition } from './leverage.js';
import { collateralSurplus, leverageZapperCanAct } from './loanReads.svelte.js';
import {
	TAB_LABELS,
	closedStatus as closedStatusOf,
	defaultLoanTab,
	linkedLoanToLookUp,
	loanLinkOf,
	loanModeFor,
	loanTabOf,
	loanTabTitle,
	loanTabs,
	selectLoan
} from './loanRoute.js';
import { buildLoanView, type LoanContext, type LoanView } from './loanView.js';
import { redemptionRisk } from './redemptionRisk.js';

export class LoanScreen implements LoanContext {
	readonly #url: () => { searchParams: { get(name: string): string | null }; pathname: string };
	#lookupPending = $state(false);
	#chosenModes = $state<Record<string, LoanMode>>({});
	#lastLoan: LoanView | null = null;

	// The loan the link names (what /loan routes decide from it is in
	// models/loan/loanRoute.ts); the tab comes from the path, whose last segment
	// names it (trailingSlash in the root +layout.ts)
	readonly link = $derived.by(() => loanLinkOf(this.#url().searchParams));
	readonly currentTab = $derived.by(() => loanTabOf(this.#url().pathname));
	/** The account's loan the link names; null while none is loaded */
	readonly trove = $derived(selectLoan(troves.troves, this.link));

	/** A loan the link names that the chain's listing missed is being looked up by its id */
	get lookupPending(): boolean {
		return this.#lookupPending;
	}

	// A link can name a loan that has since been closed or liquidated, and
	// the close tab lands here once its transaction confirms
	readonly closedStatus = $derived(closedStatusOf(this.trove));

	// A liquidation can leave collateral over, held for the owner per branch.
	// It could only be claimed from /account; upstream offers it here.
	readonly #surplusBranch = $derived(
		this.closedStatus === 'liquidated' && this.trove ? this.trove.collateralIndex : null
	);
	readonly surplus = collateralSurplus(() => {
		const account = wallet.address;
		const branchId = this.#surplusBranch;
		return account && branchId !== null ? { branchId, account } : null;
	});
	// The ETH branch holds and pays out WETH
	readonly surplusSymbol = $derived(
		this.#surplusBranch !== null && isWethBranch(this.#surplusBranch)
			? 'WETH'
			: (this.trove?.collateralSymbol ?? '')
	);

	// A redemption that pushed debt under MIN_DEBT leaves the trove zombie: the
	// protocol treats it as inactive and rejects adjustTrove, so both lever
	// up/down (which adjust under the flash loan) revert until debt is restored.
	readonly isZombie = $derived(this.trove?.isZombie === true);

	/** Redemptions since the owner's last change to the loan (upstream's redeemed-loan notice), from the subgraph */
	readonly redemptions = $derived(this.trove?.redemptions ?? null);

	// Lever up and down go through the leverage zapper, which can only act on
	// a trove whose receiver it is. That is every trove a zapper opened, every
	// loan this app opens included, not just the ones the subgraph flags
	// mightBeLeveraged; a trove opened directly on BorrowerOperations has no
	// receiver. Until the read lands, or if it fails, the flag stands in.
	// The trove is a new object at every read of its figures (once a block):
	// the read keys on its ids, or every block would start it over
	readonly #leverBranch = $derived(
		this.trove && !this.closedStatus ? this.trove.collateralIndex : null
	);
	readonly #leverTroveId = $derived(this.trove?.troveId ?? null);
	readonly #canLever = leverageZapperCanAct(() => {
		const branchId = this.#leverBranch;
		const troveId = this.#leverTroveId;
		return branchId !== null && troveId !== null ? { branchId, troveId } : null;
	});
	readonly leverable = $derived(
		this.#canLever.current ?? (this.trove?.mightBeLeveraged ? true : null)
	);
	/** The leverable read failed, and the subgraph doesn't flag the loan */
	get leverableFailed(): boolean {
		return this.#canLever.failed && this.leverable === null;
	}

	// Borrow or multiply view, as upstream's loan screen has: the choice made
	// for this loan, else the subgraph's guess from how it was opened
	readonly #modeKey = $derived(
		this.trove ? `${this.trove.collateralIndex}:${this.trove.troveId}` : null
	);
	readonly mode = $derived.by<LoanMode>(() => {
		const trove = this.trove;
		if (!trove || this.#modeKey === null) return 'borrow';
		return loanModeFor(
			this.#chosenModes[this.#modeKey],
			readLoanMode(trove.collateralIndex, trove.troveId),
			trove.mightBeLeveraged
		);
	});

	/** Whether the loan's debt and collateral are from the last on-chain read */
	readonly liveFigures = $derived(this.trove?.figures === 'live');

	// A multiply position opens on its Leverage tab, once the zapper is known
	// to be able to lever it
	readonly defaultTab = $derived(
		defaultLoanTab({
			mode: this.mode,
			isZombie: this.isZombie,
			leverable: this.leverable,
			leverableFailed: this.#canLever.failed
		})
	);

	readonly tabs = $derived(
		loanTabs(this.leverable, this.isZombie).map((id) => ({ id, label: TAB_LABELS[id] }))
	);

	// Each tab is its own page: say which in the browser's tab, whether or not
	// this loan has the tab
	readonly tabTitle = $derived(loanTabTitle(this.currentTab));

	/** The loan as the pages show it; null with no loan loaded, and then the layout renders none of it */
	readonly view = $derived.by<LoanView | null>(() => {
		const trove = this.trove;
		if (!trove) return null;
		return buildLoanView(trove, prices.getPrice(trove.collateralSymbol as CollateralSymbol));
	});

	// The children read the loan from the context. When it goes (the wallet
	// disconnects, say) they are unmounted, but one may read it once more on
	// the way out, so that read gets the last loan rather than an error.
	get loan(): LoanView {
		const current = this.view ?? this.#lastLoan;
		if (!current) throw new Error('The loan was read before one was loaded');
		this.#lastLoan = current;
		return current;
	}

	// What the multiply view shows: the equity in collateral terms and the
	// leverage (upstream's "Net value"), with the collateral as exposure
	readonly leveraged = $derived(
		this.view
			? leveragedPosition({
					branchId: this.view.branchId,
					collateral: this.view.collateralAmount,
					debt: this.view.debtAmount,
					price: prices.getPrice(this.view.collateralSymbol as CollateralSymbol) ?? null
				})
			: null
	);

	// Redemption risk: how exposed this trove is to BOLD redemptions, which
	// consume the lowest interest-rate troves first. Null until bracket data
	// loads or when the branch has no debt.
	readonly redemptionRisk = $derived(
		this.trove
			? redemptionRisk(
					protocolStats.getDebtInFront(this.trove.collateralIndex, this.trove.interestRate)
				)
			: null
	);

	// On a shutdown branch a loan can only be closed. Restrictions apply only
	// when a real trove is loaded — never for the mock fallback, or an ETH
	// shutdown would redirect users viewing the placeholder before data loads
	readonly isShutdown = $derived(
		this.trove ? shutdown.isBranchShutdown(this.trove.collateralIndex) : false
	);

	constructor(url: () => { searchParams: { get(name: string): string | null }; pathname: string }) {
		this.#url = url;

		// The loan page can be entered directly (deep link / reload), so the
		// trove store may be empty — the dashboard is the only other place that
		// fills it. Fetch for the connected account so real positions load
		// instead of falling through to the placeholder.
		$effect(() => {
			if (wallet.address) troves.fetchTroves(wallet.address);
		});

		// and its figures once a block while the loan is on screen, so one
		// redeemed or liquidated meanwhile doesn't show as it was
		$effect(() => {
			if (wallet.address) return troves.watchLiveData();
		});

		// While the list comes from the chain, a loan the link names that the
		// chain's listing missed is looked up by its id; addTrove adds it only
		// if the account holds it
		let lookupKey: string | null = null;
		$effect(() => {
			const lookup = linkedLoanToLookUp({
				source: troves.source,
				loading: troves.loading,
				selected: this.trove,
				link: this.link,
				lastKey: lookupKey
			});
			if (!lookup) return;
			lookupKey = lookup.key;
			untrack(() => {
				this.#lookupPending = true;
				troves
					.addTrove(lookup.troveId)
					.catch((error) => console.error('Failed to look up the linked loan:', error))
					.finally(() => (this.#lookupPending = false));
			});
		});
	}

	/** Load the account's loans again, after a failed read */
	retryTroves() {
		if (wallet.address) troves.fetchTroves(wallet.address);
	}

	retryLeverable() {
		this.#canLever.refresh();
	}

	/** Show this loan as a BOLD loan or as a Multiply position, and remember it in this browser */
	toggleMode() {
		const trove = this.trove;
		if (!trove || this.#modeKey === null) return;
		const next: LoanMode = this.mode === 'multiply' ? 'borrow' : 'multiply';
		this.#chosenModes[this.#modeKey] = next;
		writeLoanMode(trove.collateralIndex, trove.troveId, next);
	}

	/** The request that claims the collateral a liquidation left, or null when there is none to claim for */
	surplusClaim(account: Address): ClaimCollateralSurplusRequest | null {
		const branchId: BranchId | null = this.#surplusBranch;
		return branchId === null ? null : { flowId: 'claimCollateralSurplus', account, branchId };
	}
}

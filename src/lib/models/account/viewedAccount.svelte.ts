// What the account page shows of the account it is about, which is not
// necessarily the connected wallet's (?address=). Each section is read for that
// account directly, not through the stores: they hold the connected account's
// data, which the loan page acts on and a wallet switch clears. Each loads for
// the account shown, and clears when it changes. Create during component
// initialisation.

import { BRANCHES, isSboldEnabled } from '#lib/models/facts/deployment.js';
import { readEarnPositions } from '#lib/internals/earn/positions.js';
import { readStakingRewards } from '#lib/internals/governance/stakingRewards.js';
import { readGovernanceUserState } from '#lib/internals/governance/userState.js';
import { getSboldPosition } from '#lib/internals/sbold/vault.js';
import { readCollateralSurplus } from '#lib/internals/troves/collSurplus.js';
import { readAccountTroves } from '#lib/internals/troves/accountTroves.js';
import type { Address } from '#lib/types/index.js';
import { DerivedResource } from '#lib/utils/reactive/derivedResource.svelte.js';
import { poll } from '#lib/utils/reactive/poll.js';
import { BLOCK_TIME_MS } from '#lib/utils/timing.js';
import { accountTokenBalances } from './balances.svelte.js';

/** Collateral left over from liquidations, per branch */
async function readSurplus(account: Address) {
	const amounts = await Promise.all(BRANCHES.map((b) => readCollateralSurplus(b.id, account)));
	return BRANCHES.map((b, i) => ({
		branchId: b.id,
		symbol: b.symbol,
		amount: amounts[i]!
	})).filter((s) => s.amount > 0n);
}

export function viewedAccount(account: () => Address | null) {
	function forAccount<T>(load: (account: Address) => Promise<T>, enabled = true) {
		const shown = account();
		return shown && enabled ? () => load(shown) : null;
	}

	const surplus = new DerivedResource(() => forAccount(readSurplus), {
		label: 'load claimable collateral',
		invalidatedBy: 'loans'
	});
	// A re-read keeps the loans listed for the account and reads what the
	// chain holds of them now: the subgraph is asked once per account
	const loans: DerivedResource<Awaited<ReturnType<typeof readAccountTroves>>> = new DerivedResource(
		() =>
			forAccount((shown) => {
				const listing = loans.current?.listing;
				return listing ? readAccountTroves(shown, listing) : readAccountTroves(shown);
			}),
		{ label: 'load loans' }
	);
	const deposits = new DerivedResource(() => forAccount(readEarnPositions), {
		label: 'load stability pool deposits'
	});

	return {
		balances: accountTokenBalances(account),
		surplus,
		loans,
		deposits,
		stake: new DerivedResource(() => forAccount((a) => readGovernanceUserState(a, [])), {
			label: 'load LQTY stake'
		}),
		rewards: new DerivedResource(() => forAccount(readStakingRewards), {
			label: 'load staking rewards'
		}),
		sboldPosition: new DerivedResource(() => forAccount(getSboldPosition, isSboldEnabled()), {
			label: 'load sBOLD deposit'
		}),
		/**
		 * Read the loans, the deposits and the claimable collateral again once a
		 * block while the page shows them: a liquidation or a redemption, someone
		 * else's transaction, changes them with nothing on this page sent.
		 * Returns the stop
		 */
		watch(): () => void {
			return poll(() => {
				loans.refresh();
				deposits.refresh();
				surplus.refresh();
			}, BLOCK_TIME_MS);
		}
	};
}

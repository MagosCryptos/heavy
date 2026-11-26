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

	return {
		balances: accountTokenBalances(account),
		surplus: new DerivedResource(() => forAccount(readSurplus), {
			label: 'load claimable collateral',
			invalidatedBy: 'loans'
		}),
		loans: new DerivedResource(() => forAccount(readAccountTroves), { label: 'load loans' }),
		deposits: new DerivedResource(() => forAccount(readEarnPositions), {
			label: 'load stability pool deposits'
		}),
		stake: new DerivedResource(() => forAccount((a) => readGovernanceUserState(a, [])), {
			label: 'load LQTY stake'
		}),
		rewards: new DerivedResource(() => forAccount(readStakingRewards), {
			label: 'load staking rewards'
		}),
		sboldPosition: new DerivedResource(() => forAccount(getSboldPosition, isSboldEnabled()), {
			label: 'load sBOLD deposit'
		})
	};
}

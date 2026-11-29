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
import { derivedQuery, type Web3Query } from '#lib/utils/reactive/web3Query.svelte.js';
import { everyBlock } from '#lib/utils/reactive/blockClock.js';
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
	function forAccount<T>(name: string, load: (account: Address) => Promise<T>, enabled = true) {
		const shown = account();
		return shown && enabled ? { key: [name, shown], read: () => load(shown) } : null;
	}

	const surplus = derivedQuery(() => forAccount('claimableCollateral', readSurplus), {
		label: 'load claimable collateral',
		invalidatedBy: 'loans'
	});
	// A re-read keeps the loans listed for the account and reads what the
	// chain holds of them now: the subgraph is asked once per account
	const loans: Web3Query<Awaited<ReturnType<typeof readAccountTroves>>> = derivedQuery(
		() =>
			forAccount('accountLoans', (shown) => {
				const listing = loans.current?.listing;
				return listing ? readAccountTroves(shown, listing) : readAccountTroves(shown);
			}),
		{ label: 'load loans' }
	);
	const deposits = derivedQuery(() => forAccount('earnPositions', readEarnPositions), {
		label: 'load stability pool deposits'
	});

	return {
		balances: accountTokenBalances(account),
		surplus,
		loans,
		deposits,
		stake: derivedQuery(
			() => forAccount('governanceStake', (a) => readGovernanceUserState(a, [])),
			{
				label: 'load LQTY stake'
			}
		),
		rewards: derivedQuery(() => forAccount('stakingRewards', readStakingRewards), {
			label: 'load staking rewards'
		}),
		sboldPosition: derivedQuery(
			() => forAccount('sboldPosition', getSboldPosition, isSboldEnabled()),
			{
				label: 'load sBOLD deposit'
			}
		),
		/**
		 * Read the loans, the deposits and the claimable collateral again once a
		 * block while the page shows them: a liquidation or a redemption, someone
		 * else's transaction, changes them with nothing on this page sent.
		 * Returns the stop
		 */
		watch(): () => void {
			return everyBlock(() => {
				loans.refresh();
				deposits.refresh();
				surplus.refresh();
			});
		}
	};
}

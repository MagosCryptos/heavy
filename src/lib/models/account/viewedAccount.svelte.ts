// What the account page shows of the account it is about, which is not
// necessarily the connected wallet's (?address=). Each section is read for that
// account directly, not through the stores: they hold the connected account's
// data, which the loan page acts on and a wallet switch clears. Each loads for
// the account shown, and clears when it changes. Create during component
// initialisation.

import { BRANCHES, isSboldEnabled } from '#lib/models/facts/deployment.js';
import { earnPositionsOf } from '#lib/internals/earn/positions.js';
import { readStakingRewards } from '#lib/internals/governance/stakingRewards.js';
import { readGovernanceUserState } from '#lib/internals/governance/userState.js';
import { sboldPositionOf } from '#lib/internals/sbold/vault.js';
import { readCollateralSurplus } from '#lib/internals/troves/collSurplus.js';
import { readAccountTroves, type AccountTroves } from '#lib/internals/troves/accountTroves.js';
import type { Address } from '#lib/types/index.js';
import { everyBlock, Web3Resource } from '#lib/query/index.js';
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
	function forAccount<T>(name: string, read: (account: Address) => Promise<T>, enabled = true) {
		const shown = account();
		return shown && enabled ? { key: [name, shown], read: () => read(shown) } : null;
	}

	const surplus = new Web3Resource({
		label: 'load claimable collateral',
		invalidatedBy: 'loans',
		source: () => forAccount('claimableCollateral', readSurplus)
	});
	// A re-read keeps the loans listed for the account (what its key last
	// held) and reads what the chain holds of them now: the subgraph is asked
	// once per account
	const loans = new Web3Resource({
		label: 'load loans',
		source: () => {
			const shown = account();
			if (!shown) return null;
			return {
				key: ['accountLoans', shown],
				read: (previous: AccountTroves | null) =>
					previous ? readAccountTroves(shown, previous.listing) : readAccountTroves(shown)
			};
		}
	});
	const deposits = new Web3Resource({
		label: 'load stability pool deposits',
		source: () => {
			const shown = account();
			return shown ? earnPositionsOf(shown) : null;
		}
	});

	return {
		balances: accountTokenBalances(account),
		surplus,
		loans,
		deposits,
		stake: new Web3Resource({
			label: 'load LQTY stake',
			source: () => forAccount('governanceStake', (a) => readGovernanceUserState(a, []))
		}),
		rewards: new Web3Resource({
			label: 'load staking rewards',
			source: () => forAccount('accountStakingRewards', readStakingRewards)
		}),
		sboldPosition: new Web3Resource({
			label: 'load sBOLD deposit',
			source: () => {
				const shown = account();
				return shown && isSboldEnabled() ? sboldPositionOf(shown) : null;
			}
		}),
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

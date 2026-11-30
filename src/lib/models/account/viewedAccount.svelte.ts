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
import { Web3Value } from '#lib/query/index.js';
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

/** The account's stake, asked about no initiative: its votes are not shown */
function readStake(account: Address) {
	return readGovernanceUserState(account, []);
}

export function viewedAccount(account: () => Address | null) {
	function forAccount<T>(name: string, read: (account: Address) => Promise<T>, enabled = true) {
		const shown = account();
		return shown && enabled ? { key: [name, shown], read: () => read(shown) } : null;
	}

	// The loans, the deposits and the claimable collateral are read again once
	// a block while the page shows them: a liquidation or a redemption, someone
	// else's transaction, changes them with nothing on this page sent
	const surplus = new Web3Value({
		label: 'load claimable collateral',
		every: BLOCK_TIME_MS,
		invalidatedBy: 'loans',
		source: () => forAccount('claimableCollateral', readSurplus)
	});
	// A re-read keeps the loans listed for the account (what its key last
	// held) and reads what the chain holds of them now: the subgraph is asked
	// once per account
	const loans = new Web3Value({
		label: 'load loans',
		every: BLOCK_TIME_MS,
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
	const deposits = new Web3Value({
		label: 'load stability pool deposits',
		every: BLOCK_TIME_MS,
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
		stake: new Web3Value({
			label: 'load LQTY stake',
			read: readStake,
			of: () => {
				const shown = account();
				return shown ? [shown] : null;
			}
		}),
		rewards: new Web3Value({
			label: 'load staking rewards',
			read: readStakingRewards,
			of: () => {
				const shown = account();
				return shown ? [shown] : null;
			}
		}),
		sboldPosition: new Web3Value({
			label: 'load sBOLD deposit',
			source: () => {
				const shown = account();
				return shown && isSboldEnabled() ? sboldPositionOf(shown) : null;
			}
		})
	};
}

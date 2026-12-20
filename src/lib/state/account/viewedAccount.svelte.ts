// What the account page shows of the account it is about, which is not
// necessarily the connected wallet's (?address=). Each section is a value made
// from the reader the state objects use for the connected account (the deposits, the
// sBOLD position, the staking rewards), called with the account shown: for the
// connected account they are the state objects' own values. Each loads for the
// account shown, and shows nothing of another. Create during component
// initialisation.

import { BRANCHES, isSboldEnabled, payoutSymbol } from '#lib/state/deployment/deployment.js';
import { readEarnPositions } from '#lib/internals/earn/positions.js';
import { readStakingRewards } from '#lib/internals/governance/stakingRewards.js';
import { readGovernanceUserState } from '#lib/internals/governance/userState.js';
import { getSboldPosition } from '#lib/internals/sbold/vault.js';
import { readCollateralSurplus } from '#lib/internals/troves/collSurplus.js';
import { readTokenBalances } from '#lib/internals/web3/index.js';
import { readAccountTroves, type AccountTroves } from '#lib/internals/troves/accountTroves.js';
import type { Address } from '#lib/types/index.js';
import { Web3Value, type ReaderContext } from '#lib/web3state/index.js';

/** Collateral left over from liquidations, per branch, named as it is paid out (WETH on the ETH branch) */
async function readSurplus(account: Address) {
	const amounts = await Promise.all(BRANCHES.map((b) => readCollateralSurplus(b.id, account)));
	return BRANCHES.map((b, i) => ({
		branchId: b.id,
		symbol: payoutSymbol(b.id),
		amount: amounts[i]!
	})).filter((s) => s.amount > 0n);
}

/** The account's stake, asked about no initiative: its votes are not shown */
function readStake(account: Address) {
	return readGovernanceUserState(account, []);
}

/** An account's loans: listed once, by the subgraph or the chain, then their figures read again from the chain */
function readLoans({ previous }: ReaderContext<AccountTroves>, account: Address) {
	return previous ? readAccountTroves(account, previous.listing) : readAccountTroves(account);
}

export function viewedAccount(account: () => Address | null) {
	const shown = (): [Address] | null => {
		const address = account();
		return address ? [address] : null;
	};

	// Each is read once a block while the page shows it: a liquidation or a
	// redemption, someone else's transaction, changes the loans, the deposits
	// and the claimable collateral with nothing on this page sent
	return {
		// Its ETH, wstETH, rETH, BOLD and LQTY
		balances: new Web3Value({ label: 'load token balances', read: readTokenBalances, of: shown }),
		surplus: new Web3Value({ label: 'load claimable collateral', read: readSurplus, of: shown }),
		// A re-read keeps the loans listed for the account and reads what the
		// chain holds of them now: the subgraph is asked once per account
		loans: new Web3Value({ label: 'load loans', readWith: readLoans, of: shown }),
		// The positions state object's value, for the account shown
		deposits: new Web3Value({
			label: 'load stability pool deposits',
			read: readEarnPositions,
			of: shown
		}),
		stake: new Web3Value({ label: 'load LQTY stake', read: readStake, of: shown }),
		rewards: new Web3Value({ label: 'load staking rewards', read: readStakingRewards, of: shown }),
		// The sBOLD state object's value, for the account shown
		sboldPosition: new Web3Value({
			label: 'load sBOLD deposit',
			read: getSboldPosition,
			of: () => (isSboldEnabled() ? shown() : null)
		})
	};
}

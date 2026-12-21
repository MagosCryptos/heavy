// What the connected wallet can claim from the initiatives' bribes, scanned
// for the epoch, the account and the bribe initiatives the governance state object
// holds. Create during component initialisation.

import { governance, wallet } from '#lib/state/index.js';
import { Web3Value, type ReaderContext } from '#lib/web3state/index.js';
import type { Address, Initiative } from '#lib/types/index.js';
import { scanBribes, type BribeScan } from './bribeScan.js';

/**
 * Scanned again after a transaction that changes the stake (a claim among
 * them), and stopped when the epoch, the account or the initiatives change:
 * the scan reads two values per epoch for up to 52 epochs per initiative.
 */
// The scan walks every completed epoch of every bribe initiative: stopped
// through its signal once the epoch, account or initiatives it was for are no
// longer shown
async function scan(
	{ signal }: ReaderContext<BribeScan>,
	account: Address,
	epoch: bigint,
	epochStart: bigint,
	initiatives: Initiative[]
) {
	const found = await scanBribes({
		account,
		initiatives,
		epoch,
		epochStart,
		tokenSymbolOf: (initiative) => governance.initiativeBribes[initiative]?.tokenSymbol,
		signal
	});
	if (found === null) throw signal.reason;
	return found;
}

export function valueOfWalletClaimableBribes(): Web3Value<BribeScan> {
	return new Web3Value({
		label: 'load claimable bribes',
		forgetUnshown: true,
		// Too many reads for each block, or for every transaction: as it comes
		// to be shown, and after a transaction that changes the stake
		every: Infinity,
		invalidatedBy: 'stake',
		// A claim that would revert was built from a scan that no longer holds
		droppedBy: 'quotes',
		readWith: scan,
		of: () => {
			const account = wallet.address;
			const state = governance.governanceState;
			if (!account || !state) return null;
			const initiatives = governance.initiatives.filter((i) => i.isBribeInitiative);
			return [account, state.epoch, state.epochStart, initiatives];
		}
	});
}

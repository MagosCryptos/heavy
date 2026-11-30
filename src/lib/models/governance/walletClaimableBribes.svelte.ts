// What the connected wallet can claim from the initiatives' bribes, scanned
// for the epoch, the account and the bribe initiatives the governance store
// holds. Create during component initialisation.

import { governance, wallet } from '#lib/stores/index.js';
import { Web3Value } from '#lib/query/index.js';
import { scanBribes, type ClaimableBribe } from './bribeScan.js';

/**
 * Scanned again after a transaction that changes the stake (a claim among
 * them), and stopped when the epoch, the account or the initiatives change:
 * the scan reads two values per epoch for up to 52 epochs per initiative.
 */
export function walletClaimableBribes(): Web3Value<ClaimableBribe[]> {
	return new Web3Value({
		label: 'load claimable bribes',
		invalidatedBy: 'stake',
		retry: true,
		// A claim since may have taken them: a visit back scans before it offers any
		forgetUnshown: true,
		source: () => {
			const account = wallet.address;
			const state = governance.governanceState;
			if (!account || !state) return null;
			// Every bribe initiative, not just the ones voted for now: one voted
			// for in a past epoch and since reset to 0 is still owed (the store
			// lists those the account has voted on)
			const initiatives = governance.initiatives.filter((i) => i.isBribeInitiative);
			const { epoch, epochStart } = state;
			return {
				// As values: the store replaces its objects with equal ones on every refresh
				key: [
					'claimableBribes',
					epoch,
					account.toLowerCase(),
					...initiatives.map((i) => i.address.toLowerCase()).sort()
				],
				read: async (_previous, { signal }) => {
					const found = await scanBribes({
						account,
						initiatives,
						epoch,
						epochStart,
						tokenSymbolOf: (initiative) => governance.initiativeBribes[initiative]?.tokenSymbol,
						signal
					});
					// Stopped: what it read is nobody's
					if (found === null) throw signal.reason;
					return found;
				}
			};
		}
	});
}

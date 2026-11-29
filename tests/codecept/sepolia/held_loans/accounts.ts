// The loans the Sepolia held-loan journeys act on, each held by an account
// tests/sepolia/fixtures.ts makes from the fixture key in .env.sepolia and
// opens for real. The wallet can't sign for them, and never sends: a journey
// ends where the wallet is asked. A journey sets the state it needs (balances,
// Safety Mode, a recent rate change) by override, so it depends on the loan
// existing, not on its figures. If Sepolia's state takes a loan away (anyone
// may set its test prices), its journeys fail at the dashboard's position
// card: run `bun run sepolia:fixtures` again.

import { locate } from 'codeceptjs';
import { getAddress } from 'viem';
import { DEPOSITOR } from '../earn/accounts';

type HeldLoan = { owner: `0x${string}`; branchId: 0 | 1 | 2; troveId: bigint };

/**
 * wstETH, a rate of its own, opened on BorrowerOperations itself (no zapper):
 * adjusts go to BorrowerOperations. The fixture account's first loan (owner
 * index 0), which the Earn journeys' deposits were borrowed from
 */
export const WSTETH_DIRECT: HeldLoan = {
	owner: getAddress(DEPOSITOR),
	branchId: 1,
	troveId: 21631450479098592969067846437592158416832157036897090723433406054682246658326n
};

/** The query the loan's pages carry: its branch, and its id in hex */
export const loanQuery = ({ branchId, troveId }: HeldLoan) =>
	`?coll=${branchId}&trove=0x${troveId.toString(16)}`;

// Under /ipfs/bafytest the whole journey stays under the prefix
const PREFIX = process.env.E2E_PREFIX ?? '';
// Seconds the app may take for its live reads
export const LIVE_READS_SEC = 40;

/**
 * Where every held-loan journey starts: the dashboard, connecting from the
 * top bar, and the loan's card under Your Positions, which opens its Update
 * Loan tab
 */
export function openLoanFromDashboard(I: CodeceptJS.I, held: HeldLoan) {
	I.amOnPage('/');
	I.click('Connect Wallet', 'header');
	I.chooseTestWalletInModal();
	I.waitForText('Borrow Position', LIVE_READS_SEC, 'main');
	I.click(locate('a').withText('Borrow Position'), 'main');
	I.waitForText('Manage Loan', LIVE_READS_SEC, 'main');
	I.seeCurrentPathEquals(`${PREFIX}/loan/colldebt/`);
	I.seeInCurrentUrl(loanQuery(held));
}

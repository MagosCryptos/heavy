// The Sepolia accounts the held-loan journeys act as, each holding one loan,
// found on 2026-11-29 by walking each branch's SortedTroves and keeping loans
// whose owner (TroveNFT.ownerOf) has no code and holds no other loan:
// interestBatchManagerOf says whether a loan is in a batch, and
// removeManagerReceiverOf whether the branch's leverage zapper is its receiver
// (only then can it be levered, or closed from collateral, and on ETH only then
// do repay and close go through the zapper and need a BOLD allowance). One is
// the fixture account's own (tests/sepolia/fixtures.ts), the only loan on
// Sepolia opened on BorrowerOperations itself. The wallet can't sign for them,
// and never sends: a journey ends where the wallet is asked. A journey sets the
// state it needs (balances, Safety Mode, a recent rate change) by override, so
// it depends on the loan existing, not on its figures. If an owner closes a
// loan, or Sepolia's test prices liquidate it, its journeys fail at the
// dashboard's position card: find another the same way and change it here
// (the fixture's own: run `bun run sepolia:fixtures` again).

import { locate } from 'codeceptjs';
import { getAddress } from 'viem';
import { DEPOSITOR } from '../earn/accounts';

type HeldLoan = { owner: `0x${string}`; branchId: 0 | 1 | 2; troveId: bigint };

const loan = (owner: string, branchId: 0 | 1 | 2, troveId: string): HeldLoan => ({
	owner: getAddress(owner),
	branchId,
	troveId: BigInt(troveId)
});

/**
 * wstETH, a rate of its own, opened on BorrowerOperations itself (no zapper):
 * adjusts go to BorrowerOperations. The fixture account's (owner index 0)
 */
export const WSTETH_DIRECT = loan(
	DEPOSITOR,
	1,
	'21631450479098592969067846437592158416832157036897090723433406054682246658326'
);

/** wstETH, a rate of its own, the zapper its receiver, about 1.35x */
export const WSTETH_ZAPPED = loan(
	'0x308ac065548D26839f14D3DF7b72eB15c99d8Af0',
	1,
	'0x63ef2ca1f19a5970422df64b79a570af736bfb9cf84bc2338e9d875dff38f84e'
);

/** wstETH, a rate of its own, the zapper its receiver, about 1.7x */
export const WSTETH_LEVERED = loan(
	'0x2E42B96842E4EB23A7617159efa89fC9Cb206CCE',
	1,
	'0x99ac0501e86556c3b8e1a9795d54d4b9a8e6b7e3f0166cdf27cb94ce74022591'
);

/** rETH, a rate of its own, the zapper its receiver, about 2.2x */
export const RETH_ZAPPED = loan(
	'0x2a8143192E5d34d09B731301600bee8753971256',
	2,
	'0x6e679fbea97308440f6fd1e3058bacb39948cf2b60375e01be16370bee0140d6'
);

/** ETH, a rate of its own, the zapper its receiver, a debt of about 10,700 BOLD */
export const ETH_ZAPPED = loan(
	'0x617512FA7d3fd26bdA51b9Ac8c23b04a48D625f1',
	0,
	'0xd5f30c81dcc4a3ab176245d5ed1b46edde30fd9e036a57f779a85e18720b65c4'
);

/** ETH, in a delegate's batch (not one of the fixtures' delegates), the zapper its receiver */
export const ETH_BATCHED = loan(
	'0x4cF731fa68aa4DdcC34236cf3E1644e0AAec216D',
	0,
	'0x6124e8aa76af0a196a933ac7c968ce91c7f494c36b2ee56315c66bef8d25efd9'
);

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

// The real mainnet accounts the held-loan journeys act as, each holding one
// loan, found on 2026-11-28 by walking each branch's SortedTroves and keeping
// loans whose owner (TroveNFT.ownerOf) has no code: interestBatchManagerOf
// says whether a loan is in a batch, and removeManagerReceiverOf whether the
// branch's leverage zapper is its receiver (only then can it be levered, or
// closed from collateral, and on ETH only then do repay and close go through
// the zapper and need a BOLD allowance). The wallet can't sign for them, and
// never sends: a journey ends where the wallet is asked. A journey sets the
// state it needs (balances, Safety Mode, a recent rate change) by override,
// so it depends on the loan existing, not on its figures. If an owner closes
// a loan, its journeys fail at the dashboard's position card: find another
// the same way and change it here.

import { locate } from 'codeceptjs';
import { getAddress } from 'viem';

type HeldLoan = { owner: `0x${string}`; branchId: 0 | 1 | 2; troveId: bigint };

const loan = (owner: string, branchId: 0 | 1 | 2, troveId: string): HeldLoan => ({
	owner: getAddress(owner),
	branchId,
	troveId: BigInt(troveId)
});

/** wstETH, a rate of its own, opened without the zapper: adjusts go to BorrowerOperations */
export const WSTETH_DIRECT = loan(
	'0x300afbE08EE4619EC93524f9255CE59a013a5b63',
	1,
	'101180996854003979002445602499597652037033691451574742605941521683203409420275'
);

/** wstETH, a rate of its own, the zapper its receiver */
export const WSTETH_ZAPPED = loan(
	'0x9d7f5B1E74E14654ecD6e13A50807b244dE5367F',
	1,
	'43985189852999816682807789072545661377597469269070913457218578198252126222023'
);

/** wstETH, a rate of its own, the zapper its receiver, about 1.6x */
export const WSTETH_LEVERED = loan(
	'0xdA5e1FE535f4e35C639B778f252eC928E45907F3',
	1,
	'41534034473965272810798988864956833216335152170575884337819935653016057330911'
);

/** rETH, a rate of its own, the zapper its receiver, about 3.7x */
export const RETH_ZAPPED = loan(
	'0x29e99312e9B87b39d22601Ac009Ba04142014f0E',
	2,
	'2087215997883984823989857570303840868393009558886359831340025592090082383801'
);

/** ETH, a rate of its own, the zapper its receiver */
export const ETH_ZAPPED = loan(
	'0x3A97c4D45780Cb0fc4c3360A159Dc34880471E40',
	0,
	'76644164784179620742770980521122404492957630011099776190635420880325375548327'
);

/** ETH, a rate of its own, the zapper its receiver, at 0.5% */
export const ETH_CHEAP = loan(
	'0x5DDf5fF6902e7D2c97E28FA97cacaC3fd137A95D',
	0,
	'22412517865912344610666591322850826630726594253808037974356128721405243892759'
);

/** ETH, in a delegate's batch, the zapper its receiver */
export const ETH_BATCHED = loan(
	'0xa7c2B68Fe04cD448BCCd582063DeEb2dcE70143b',
	0,
	'42330887742072794122134664877258432260520124990543331379638096174681497590263'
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

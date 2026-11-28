// Who the Earn journeys act as, on Sepolia. A first deposit is a fresh key
// holding BOLD by override. Everything else is DEPOSITOR, the fixture account
// tests/sepolia/fixtures.ts makes from the key in .env.sepolia: a wstETH loan,
// and 1,000 BOLD in each of the three stability pools, deposited for real.
// The journeys never send, so they leave its positions as they are. If
// Sepolia's state takes one away (anyone may set its test prices), the
// journeys fail at the figures it should show: run `bun run sepolia:fixtures`
// again. A new key there means a new address here.

import { locate } from 'codeceptjs';

export const DEPOSITOR = '0x644fe3c9424C1E659ed9789C7ceA591e81B4739b';

// Under /ipfs/bafytest the whole journey stays under the prefix
const PREFIX = process.env.E2E_PREFIX ?? '';
// Seconds the app may take for its live reads
export const LIVE_READS_SEC = 40;

const POOLS = {
	ETH: { name: 'ETH Stability Pool', path: 'eth' },
	WSTETH: { name: 'wstETH Stability Pool', path: 'wsteth' },
	RETH: { name: 'rETH Stability Pool', path: 'reth' }
} as const;

/**
 * Where every Earn journey starts: the dashboard, connecting from the top bar,
 * and the pool's Deposit button in the Earn Rewards table, which opens the
 * pool's page on its Deposit tab
 */
export function openPoolFromDashboard(I: CodeceptJS.I, pool: keyof typeof POOLS) {
	const { name, path } = POOLS[pool];
	I.amOnPage('/');
	I.click('Connect Wallet', 'header');
	I.chooseTestWalletInModal();
	I.waitForText('Earn Rewards', LIVE_READS_SEC, 'main');
	// By the pool's name exactly: "ETH Stability Pool" is in the other two rows' names too
	I.click('Deposit', locate('tr').withDescendant(locate('*').withTextEquals(name)));
	I.waitForText('Deposit Amount', LIVE_READS_SEC, 'main');
	I.seeCurrentPathEquals(`${PREFIX}/earn/${path}/`);
	// The pool's own page names it by its symbol in capitals ("RETH Stability Pool")
	I.see(`${pool} Stability Pool`, 'h1');
}

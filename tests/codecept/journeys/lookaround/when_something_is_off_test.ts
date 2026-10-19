// A visitor looks around while something is off, and the shell says so: a
// branch in Safety Mode, the RPC down, the subgraph down. Each is forced the
// way it would arrive (the chain's state overridden, requests failing), and the
// visitor keeps moving through the app's own navigation: the warning belongs to
// the shell, so it is on every page, not just the one that loaded first. Where
// the banner offers something, the visitor takes it.

import { expect } from '@playwright/test';
import { locate } from 'codeceptjs';

Feature('Look around: when something is off');

// Under /ipfs/bafytest the whole tour stays under the prefix
const PREFIX = process.env.E2E_PREFIX ?? '';
const NAVIGATION = 'nav';
const SAFETY_MODE_WARNING = 'The ETH branch is in Safety Mode. Borrowing restrictions apply.';
const RPC_DOWN_WARNING = 'RPC connection error: unable to fetch data.';
const SUBGRAPH_DOWN_WARNING = 'Some data is currently unavailable (The Graph)';
// Seconds the app may take for its live reads
const LIVE_READS_SEC = 40;

After(({ I }) => I.seeNoPageErrors());

Scenario('a branch in Safety Mode is flagged on every page', async ({ I }) => {
	// ETH's ActivePool owes far more than the branch could ever hold against it
	await I.haveChainState({ branchUnderCcr: 0 });

	I.amOnPage('/');
	I.waitForText(SAFETY_MODE_WARNING, LIVE_READS_SEC);

	I.click('Borrow', NAVIGATION);
	I.seeCurrentPathEquals(`${PREFIX}/borrow/eth/`);
	I.see(SAFETY_MODE_WARNING);

	I.click('Earn', NAVIGATION);
	I.seeCurrentPathEquals(`${PREFIX}/earn/`);
	I.see(SAFETY_MODE_WARNING);

	// The other branches are not named
	I.dontSee('wstETH branch');
	I.dontSee('rETH branch is in Safety Mode');
});

Scenario('the RPC going down is flagged, and the banner offers another', async ({ I }) => {
	await I.haveDataSourceDown('rpc');

	I.amOnPage('/');
	I.waitForText(RPC_DOWN_WARNING, LIVE_READS_SEC);

	I.click('Borrow', NAVIGATION);
	I.seeCurrentPathEquals(`${PREFIX}/borrow/eth/`);
	I.see(RPC_DOWN_WARNING);

	// Change RPC opens the Data sources modal, and Cancel leaves everything as it was
	I.click('Change RPC');
	I.waitForText('Save & Reload');
	I.click('Cancel');
	I.dontSee('Save & Reload');
	I.see(RPC_DOWN_WARNING);
});

Scenario('the subgraph going down is flagged, and the app reads the chain', async ({ I }) => {
	await I.haveDataSourceDown('subgraph');

	I.amOnPage('/');
	I.waitForText(SUBGRAPH_DOWN_WARNING, LIVE_READS_SEC);
	// What the chain answers on its own is still there
	I.waitForRowText('Ethereum', /\$\d[\d,]*(\.\d{1,2})?/);

	I.click('Earn', NAVIGATION);
	I.seeCurrentPathEquals(`${PREFIX}/earn/`);
	I.see(SUBGRAPH_DOWN_WARNING);
	I.waitForText('ETH Stability Pool', LIVE_READS_SEC);

	// The banner's Learn more goes to Liquity's own explanation
	// (under a gateway path the gateway warning has a Learn more of its own)
	const subgraphBanner = locate('.info-banner').withText(SUBGRAPH_DOWN_WARNING);
	const href = await I.grabAttributeFrom(
		locate('a').withText('Learn more').inside(subgraphBanner),
		'href'
	);
	expect(href).toContain('docs.liquity.org');
});

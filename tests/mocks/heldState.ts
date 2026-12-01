// What the protocol state objects hold, put there by a test of something that
// shows it (a banner, the shell): the state objects read themselves while
// shown, so a test that mounts one of their readers holds a value for each
// state object it shows, or the state object would go and read. Each is held
// as what the state object's reader last read, and is fresh for the state
// object's own period: a value with none (it is read at every showing: the ETH
// balance, a position) can't be held, and a test replaces its reader or the
// state object's field instead.

import type { pools, safetyMode, shutdown } from '#lib/state/index.js';
import type { CollateralSymbol, LiquityStats } from '#lib/types/index.js';
import { readLiquityStats } from '#lib/state/protocol/liquityStats.svelte.js';
import { readPoolStats } from '#lib/state/protocol/pools.svelte.js';
import { readPrice } from '#lib/state/protocol/prices.svelte.js';
import { readSafetyStatuses } from '#lib/state/protocol/safetyMode.svelte.js';
import { readShutdownStatuses } from '#lib/state/protocol/shutdown.svelte.js';
import { holdRead } from '#lib/query/testing.svelte.js';

const SYMBOLS: CollateralSymbol[] = ['ETH', 'WSTETH', 'RETH'];

/** The branches' shutdown statuses: none shut down by default */
export function holdShutdown(statuses: typeof shutdown.branchStatuses = []): void {
	holdRead(readShutdownStatuses, [], statuses);
}

/** The branches' safety statuses: none in Safety Mode by default */
export function holdSafetyMode(statuses: typeof safetyMode.branchStatuses = []): void {
	holdRead(readSafetyStatuses, [], statuses);
}

/** The stability pools' stats: none read by default */
export function holdPools(stats: typeof pools.pools = []): void {
	holdRead(readPoolStats, [], stats);
}

/** Each branch's price reading: $2,000 from the oracle unless said stale or failed */
export function holdPrices(
	said: {
		stale?: Partial<Record<CollateralSymbol, boolean>>;
		oracleFailed?: Partial<Record<CollateralSymbol, boolean>>;
	} = {}
): void {
	for (const [branchId, symbol] of SYMBOLS.entries()) {
		holdRead(readPrice, [branchId], {
			price: 2000n * 10n ** 18n,
			status: said.stale?.[symbol] ? 'stale' : 'fresh',
			oracleFailed: said.oracleFailed?.[symbol] ?? false
		});
	}
}

/** The Liquity stats API's figures: an answer with nothing in it by default */
export function holdLiquityStats(stats: Partial<LiquityStats> = {}): void {
	holdRead(readLiquityStats, [], {
		totalBoldSupply: null,
		totalDebtPending: null,
		totalCollValue: null,
		totalSpDeposits: null,
		totalValueLocked: null,
		maxSpApy: null,
		// A branch the API said nothing of has no figures
		branch: {} as LiquityStats['branch'],
		prices: {},
		boldYield: [],
		sBOLD: null,
		yBOLD: null,
		...stats
	});
}

/** Everything the shell's banners show on every page, with nothing to say */
export function holdShellState(): void {
	holdShutdown();
	holdSafetyMode();
	holdPools();
	holdPrices();
}

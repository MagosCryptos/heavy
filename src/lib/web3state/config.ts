// What the layer is told by the app that uses it: how it reaches the chain
// (the app's wagmi config), the chain's pace, how long it waits, and where a
// failure is reported. This is the one way in: no function of the layer takes
// a config, and no class an option for one. It knows nothing else of the
// app, and imports nothing of it (tests/unit/architecture/web3stateBoundary.test.ts).
// The defaults are Ethereum's; an app passes its own once, as it starts
// (`configure`), and they are read as they are used, so the order of imports
// doesn't matter.

import type { Config } from '@wagmi/core';
import type { Web3ChainSettings } from './position.js';
import type { Web3FlowSettings } from './web3Flow.svelte.js';

// Ethereum's mainnet
const ETHEREUM_CHAIN_ID = 1;
// Ethereum's slot time: a block lands only on a 12 s slot
const ETHEREUM_BLOCK_TIME_MS = 12_000;
// A read is a few requests, some in turn; this is for one that never settles
const READ_TIMEOUT_MS = 120_000;
const DEBOUNCE_MS = 300;
// A failed read is tried again after 5, 15 and 45 s, then every minute
const RETRY_BACKOFF_MS = [5_000, 15_000, 45_000];
const RETRY_EVERY_MS = 60_000;

export const config = {
	/** How often the chain can hold something new: its block time */
	blockTimeMs: ETHEREUM_BLOCK_TIME_MS,
	/** How long a read gets before it counts as failed: one that never settles would be joined for ever */
	readTimeoutMs: READ_TIMEOUT_MS,
	/** How long typing must pause before a value read for it (`debounce`) is read */
	debounceMs: DEBOUNCE_MS,
	/** How long a read that has failed `failures` times in a row waits before it is tried again */
	retryDelay: (failures: number): number => RETRY_BACKOFF_MS[failures - 1] ?? RETRY_EVERY_MS,
	/** Told of a failure nobody is handed: the first of a run of failed reads, a refresh that threw */
	onError: (message: string, error: unknown): void => console.error(message, error),
	/**
	 * The wagmi config the layer reaches the chain through: every read, the
	 * head, a receipt, the simulation before a send. The one the app made, told
	 * once: nothing else of the layer is handed one. None until the app says
	 */
	wagmi: null as Config | null,
	/** The chain the app reads, and sends on */
	chain: { id: () => ETHEREUM_CHAIN_ID } as Web3ChainSettings,
	/** What every flow of the app shares: who signs, how a failure is said. None until the app says */
	flows: null as Web3FlowSettings | null
};

/** The wagmi config the layer was told, once it has been */
export function wagmiConfig(): Config {
	if (!config.wagmi) {
		throw new Error(
			'Nothing can be read, or sent, before the layer is told how it reaches the chain: configure({ wagmi })'
		);
	}
	return config.wagmi;
}

/** What every flow of the app shares, once it has said */
export function flowSettings(): Web3FlowSettings {
	if (!config.flows) {
		throw new Error(
			'Nothing can be sent, or counted as waiting, before the layer is told who signs: configure({ flows })'
		);
	}
	return config.flows;
}

/** Sets what the app passes, and leaves the rest as it is */
export function configure(given: Partial<typeof config>): void {
	Object.assign(config, given);
}

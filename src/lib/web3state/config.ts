// What the layer is told by the app that uses it: how it reaches the chain
// (the app's wagmi config), who signs, the chain's pace, how long it waits,
// and where a failure is reported. This is the one way in: no function of the layer takes
// a config, and no class an option for one. It knows nothing else of the
// app, and imports nothing of it (tests/unit/architecture/web3stateBoundary.test.ts).
// The defaults are Ethereum's; an app passes its own once, as it starts
// (`configure`), and they are read as they are used, so the order of imports
// doesn't matter.

import type { Config } from '@wagmi/core';
import type { Abi, Address } from 'viem';
import type { Web3ChainSettings } from './position.js';
import type { Web3FlowSettings } from './web3Flow.svelte.js';

/**
 * The wallet, as the app holds it: who signs what is sent, and whose
 * transactions are counted as waiting. Told once (`configure({ signer })`)
 */
export interface Web3SignerSettings {
	/**
	 * The config that holds the wallet's connection, which a call is signed
	 * through; the one the layer reads through (`configure({ wagmi })`)
	 * where it is left out, or null (not loaded yet)
	 */
	wagmi?: () => Config | null;
	/**
	 * The account connected now, if one is. Tracked as a $derived is: the
	 * count of its waiting transactions (`waitingTransactions`) follows it
	 */
	account: () => Address | null | undefined;
	/** The chain the wallet is on, when that is known */
	chainId: () => number | undefined;
	/** Has `changed` called whenever either changes, until the stop it returns */
	onChange: (changed: () => void) => () => unknown;
}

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
	/** Who signs, and whose transactions wait: the wallet as the app holds it. None until the app says */
	signer: null as Web3SignerSettings | null,
	/**
	 * The errors a call can revert with beside those its own ABI declares,
	 * since a revert bubbles up through a contract that declares none of it:
	 * the simulation before a send is decoded with them
	 */
	errors: [] as Abi,
	/** What every flow of the app shares: how a failure is said, how a multisig is followed. None until the app says */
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

/** Who signs, once the app has said */
export function signerSettings(): Web3SignerSettings {
	if (!config.signer) {
		throw new Error(
			'Nothing can be sent, or counted as waiting, before the layer is told who signs: configure({ signer })'
		);
	}
	return config.signer;
}

/** What every flow of the app shares, once it has said */
export function flowSettings(): Web3FlowSettings {
	if (!config.flows) {
		throw new Error(
			'No flow can be made before the layer is told what every flow shares: configure({ flows })'
		);
	}
	return config.flows;
}

/** Sets what the app passes, and leaves the rest as it is */
export function configure(given: Partial<typeof config>): void {
	Object.assign(config, given);
}

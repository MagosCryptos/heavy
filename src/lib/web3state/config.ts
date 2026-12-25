// What the layer is told by the app that uses it: how it reaches the chain
// (the app's wagmi config), who signs, the chain's pace, how long it waits,
// and where a failure is reported. This is the one way in: no function of the layer takes
// a config, and no class an option for one. It knows nothing else of the
// app, and imports nothing of it (tests/unit/architecture/web3stateBoundary.test.ts).
// The defaults are Ethereum's; an app passes its own once, as it starts
// (`configure`), and they are read as they are used, so the order of imports
// doesn't matter.

import type { Abi, Address, Client, Config } from './sharedPackages.js';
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
// Ethereum's slot time: a block lands only on a 12 s slot. What viem assumes
// too of a chain that names no block time
const ETHEREUM_BLOCK_TIME_MS = 12_000;
// What a write gets over its gas estimate unless the app says otherwise: the
// larger of these two. Its gas can grow between the estimate and the block
// it lands in, as others' transactions change what it walks (an insert into
// a sorted list on mainnet cost 29k more for each entry landed beside it,
// and 381k more once both its neighbours had moved), and wallets add little
// or nothing to a request without gas (MetaMask nothing on a custom RPC:
// both measured 2026-11-28). Neither viem nor wagmi adds any
const GAS_MIN_HEADROOM = 100_000n;
const GAS_RELATIVE_HEADROOM_DIVISOR = 4n;
// A read is a few requests, some in turn; this is for one that never settles
const READ_TIMEOUT_MS = 120_000;
const DEBOUNCE_MS = 300;
// A failed read is tried again after 5, 15 and 45 s, then every minute
const RETRY_BACKOFF_MS = [5_000, 15_000, 45_000];
const RETRY_EVERY_MS = 60_000;

export const config = {
	/**
	 * How often a chain can hold something new, for every chain, where the app
	 * says so. Told nothing, each chain's is its own: the `blockTime` of its
	 * chain in the wagmi config (`blockTimeOf`)
	 */
	blockTimeMs: undefined as number | undefined,
	/** How long a read gets before it counts as failed: one that never settles would be joined for ever */
	readTimeoutMs: READ_TIMEOUT_MS,
	/** How long typing must pause before a value read for it (`debounce`) is read */
	debounceMs: DEBOUNCE_MS,
	/** How long a read that has failed `failures` times in a row waits before it is tried again */
	retryDelay: (failures: number): number => RETRY_BACKOFF_MS[failures - 1] ?? RETRY_EVERY_MS,
	/**
	 * What a write is sent with over its gas estimate, for an account that
	 * signs with its own key: a quarter of the estimate, or 100k where that is
	 * more, unless the app says otherwise. A call that needs more names its
	 * own least (`writeContract(call, { minGasHeadroom })`), and gets the
	 * larger of the two
	 */
	gasHeadroom: (estimate: bigint): bigint => {
		const relative = estimate / GAS_RELATIVE_HEADROOM_DIVISOR;
		return relative > GAS_MIN_HEADROOM ? relative : GAS_MIN_HEADROOM;
	},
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

/**
 * How often `chainId` can hold something new: what the app told for every
 * chain (`configure({ blockTimeMs })`), else the chain's own `blockTime` in
 * the wagmi config the layer was told, else Ethereum's, which is what viem
 * takes for a chain that names none. Until 2026-12-25 it was one number the
 * app told beside a config whose chains could each say their own
 */
export function blockTimeOf(chainId: number): number {
	return (
		config.blockTimeMs ??
		config.wagmi?.chains.find((chain) => chain.id === chainId)?.blockTime ??
		ETHEREUM_BLOCK_TIME_MS
	);
}

/**
 * The client `chainId` is reached through: the one the wagmi config the layer
 * was told holds for it, which every read of the chain, every simulation and
 * every wait for a receipt goes out through. A chain the config was not given
 * has none, and wagmi's config says so with its own error
 * (`ChainNotConfiguredError`).
 */
export function clientOf(chainId: number): Client {
	return wagmiConfig().getClient({ chainId } as never);
}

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

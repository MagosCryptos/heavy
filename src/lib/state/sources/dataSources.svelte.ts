// Whether the Data sources modal is open, and the overrides in effect. The
// overrides are read once: saving new ones reloads the page.

import {
	checkStoredRpc,
	dropRpcOverride,
	readRpcOverride,
	readSubgraphOverride,
	reloadPage,
	takeDroppedRpcReason
} from '#lib/internals/web3/dataSourceOverride.js';
import { CHAIN_CONFIG, DEFAULT_RPC_URL } from '#lib/internals/web3/env.js';

class DataSources {
	open = $state(false);
	readonly rpcOverride = readRpcOverride();
	readonly subgraphOverride = readSubgraphOverride();
	/** Why this load found its stored RPC removed (see verifyStoredRpc), for the banner */
	readonly droppedRpcReason = takeDroppedRpcReason();

	get isCustom(): boolean {
		return this.rpcOverride !== null || this.subgraphOverride !== null;
	}

	openModal() {
		this.open = true;
	}

	/**
	 * Check the stored RPC against the chain at boot. One that serves another
	 * chain (`*.infura.io` also serves Sepolia) or whose latest block is far
	 * behind the app's own is removed and the page reloads on that, with a notice;
	 * otherwise it would read as healthy and show empty or old data.
	 */
	async verifyStoredRpc(): Promise<void> {
		if (this.rpcOverride === null) return;
		const problem = await checkStoredRpc(this.rpcOverride, CHAIN_CONFIG.id, DEFAULT_RPC_URL);
		if (problem !== null && dropRpcOverride(problem)) reloadPage();
	}
}

export const dataSources = new DataSources();

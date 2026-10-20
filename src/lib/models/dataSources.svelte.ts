// The Data sources modal's form: the RPC and subgraph URLs being edited,
// checked and saved. Create during component initialisation.

import { dataSources } from '#lib/stores/index.js';
import { CHAIN_CONFIG, DEFAULT_RPC_URL } from '#lib/internals/web3/env.js';
import {
	ANY_HOST,
	checkRpcUrl,
	checkSubgraphUrl,
	configuredSubgraphOrigin,
	reloadPage,
	verifyRpc,
	verifySubgraph,
	writeDataSources
} from '#lib/internals/web3/dataSourceOverride.js';

export class DataSourcesForm {
	rpcText = $state(dataSources.rpcOverride ?? '');
	subgraphText = $state(dataSources.subgraphOverride ?? '');
	rpcError = $state('');
	subgraphError = $state('');
	checking = $state(false);

	/** Hosts only: the URLs can carry API keys */
	readonly defaultRpcHost = (() => {
		try {
			return new URL(DEFAULT_RPC_URL).host;
		} catch {
			return 'the app’s host';
		}
	})();
	readonly subgraphOrigin = configuredSubgraphOrigin();
	/** Whether a URL may be on any host, not only the ones the app lists */
	readonly anyHost = ANY_HOST;

	readonly rpc = $derived(this.rpcText.trim());
	readonly subgraph = $derived(this.subgraphText.trim());
	readonly rpcChanged = $derived(this.rpc !== (dataSources.rpcOverride ?? ''));
	readonly subgraphChanged = $derived(this.subgraph !== (dataSources.subgraphOverride ?? ''));
	/** What is saved only removes an override */
	readonly onlyClearing = $derived(
		(this.rpcChanged || this.subgraphChanged) &&
			!(this.rpcChanged && this.rpc) &&
			!(this.subgraphChanged && this.subgraph)
	);

	/** Back to what is in effect, with no complaint */
	reset() {
		this.rpcText = dataSources.rpcOverride ?? '';
		this.subgraphText = dataSources.subgraphOverride ?? '';
		this.rpcError = '';
		this.subgraphError = '';
	}

	/** Check what was typed, then store it and reload; a complaint stays in `rpcError` or `subgraphError` */
	async save() {
		this.rpcError = '';
		this.subgraphError = '';

		const rpcCheck = this.rpc ? checkRpcUrl(this.rpc) : null;
		const subgraphCheck = this.subgraph ? checkSubgraphUrl(this.subgraph) : null;
		if (rpcCheck && !rpcCheck.ok) this.rpcError = rpcCheck.error;
		if (subgraphCheck && !subgraphCheck.ok) this.subgraphError = subgraphCheck.error;
		if (rpcCheck?.ok === false || subgraphCheck?.ok === false) return;
		const rpcUrl = rpcCheck?.ok ? rpcCheck.url : null;
		const subgraphUrl = subgraphCheck?.ok ? subgraphCheck.url : null;

		this.checking = true;
		try {
			const [rpcProblem, subgraphProblem] = await Promise.all([
				rpcUrl && this.rpcChanged ? verifyRpc(rpcUrl, CHAIN_CONFIG.id) : null,
				subgraphUrl && this.subgraphChanged ? verifySubgraph(subgraphUrl) : null
			]);
			this.rpcError = rpcProblem ?? '';
			this.subgraphError = subgraphProblem ?? '';
			if (rpcProblem || subgraphProblem) return;

			writeDataSources({ rpc: rpcUrl, subgraph: subgraphUrl });
			reloadPage();
		} finally {
			this.checking = false;
		}
	}
}

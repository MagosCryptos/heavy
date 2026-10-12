// Whether the Data sources modal is open, and the overrides in effect. The
// overrides are read once: saving new ones reloads the page.

import { readRpcOverride, readSubgraphOverride } from '#lib/web3/dataSourceOverride.js';

class DataSourcesStore {
	open = $state(false);
	readonly rpcOverride = readRpcOverride();
	readonly subgraphOverride = readSubgraphOverride();

	get isCustom(): boolean {
		return this.rpcOverride !== null || this.subgraphOverride !== null;
	}

	openModal() {
		this.open = true;
	}
}

export const dataSources = new DataSourcesStore();

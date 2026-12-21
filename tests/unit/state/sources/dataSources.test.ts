import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';

/**
 * The data sources state object checks a stored RPC against the chain at boot. One
 * for another chain, or far behind, is removed and the page reloads on the
 * app's own with a notice, instead of reading as healthy.
 */

const STORED = 'https://eth.drpc.org/';

let checkStoredRpc: ReturnType<typeof vi.fn>;
let dropRpcOverride: ReturnType<typeof vi.fn>;
let reloadPage: ReturnType<typeof vi.fn>;
let takeDroppedRpcReason: ReturnType<typeof vi.fn>;

async function loadDataSources(stored: string | null) {
	vi.resetModules();
	vi.doMock('#lib/internals/web3/dataSourceOverride.js', () => ({
		readRpcOverride: () => stored,
		readSubgraphOverride: () => null,
		checkStoredRpc,
		dropRpcOverride,
		reloadPage,
		takeDroppedRpcReason
	}));
	return (await import('#lib/state/sources/dataSources.svelte.js')).dataSources;
}

beforeEach(() => {
	checkStoredRpc = vi.fn().mockResolvedValue(null);
	dropRpcOverride = vi.fn().mockReturnValue(true);
	reloadPage = vi.fn();
	takeDroppedRpcReason = vi.fn().mockReturnValue(null);
});

afterEach(() => {
	vi.doUnmock('#lib/internals/web3/dataSourceOverride.js');
	vi.resetModules();
});

describe('dataSources.verifyStoredRpc', () => {
	it("checks the stored RPC against this chain, and the build's own RPC", async () => {
		const dataSources = await loadDataSources(STORED);
		await dataSources.verifyStoredRpc();
		expect(checkStoredRpc).toHaveBeenCalledWith(STORED, 1, 'https://ethereum-rpc.publicnode.com');
	});

	it('keeps an RPC that passes, and does not reload', async () => {
		const dataSources = await loadDataSources(STORED);
		await dataSources.verifyStoredRpc();
		expect(dropRpcOverride).not.toHaveBeenCalled();
		expect(reloadPage).not.toHaveBeenCalled();
	});

	it('removes an RPC that fails with the reason, and reloads on the app’s own', async () => {
		checkStoredRpc.mockResolvedValue('It serves chain 11155111, not chain 1.');
		const dataSources = await loadDataSources(STORED);
		await dataSources.verifyStoredRpc();
		expect(dropRpcOverride).toHaveBeenCalledWith('It serves chain 11155111, not chain 1.');
		expect(reloadPage).toHaveBeenCalledTimes(1);
	});

	// Reloading would check the same RPC again and loop
	it('does not reload when the RPC could not be removed', async () => {
		checkStoredRpc.mockResolvedValue('It serves chain 11155111, not chain 1.');
		dropRpcOverride.mockReturnValue(false);
		const dataSources = await loadDataSources(STORED);
		await dataSources.verifyStoredRpc();
		expect(reloadPage).not.toHaveBeenCalled();
	});

	it('asks nothing when there is no stored RPC', async () => {
		const dataSources = await loadDataSources(null);
		await dataSources.verifyStoredRpc();
		expect(checkStoredRpc).not.toHaveBeenCalled();
		expect(reloadPage).not.toHaveBeenCalled();
	});
});

describe('dataSources.droppedRpcReason', () => {
	it('is the reason the last load removed the stored RPC', async () => {
		takeDroppedRpcReason.mockReturnValue('It serves chain 11155111, not chain 1.');
		const dataSources = await loadDataSources(null);
		expect(dataSources.droppedRpcReason).toBe('It serves chain 11155111, not chain 1.');
	});

	it('is null when the last load removed nothing', async () => {
		const dataSources = await loadDataSources(null);
		expect(dataSources.droppedRpcReason).toBeNull();
	});
});

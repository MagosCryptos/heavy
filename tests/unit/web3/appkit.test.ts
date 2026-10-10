import { describe, it, expect } from 'vitest';
import { getClient } from '@wagmi/core';
import { wagmiConfig } from '#lib/web3/appkit.js';
import { CHAIN_CONFIG } from '#lib/web3/config.js';

describe('wagmiConfig', () => {
	it('reads from the configured RPC first, with AppKit’s RPC as the fallback', () => {
		const client = getClient(wagmiConfig, { chainId: CHAIN_CONFIG.id });
		const transports = (client?.transport as { transports?: { value?: { url?: string } }[] })
			.transports;
		const urls = transports?.map((t) => t.value?.url);

		expect(urls?.[0]).toBe(CHAIN_CONFIG.rpcUrl);
		expect(urls?.[1]).toMatch(/^https:\/\/rpc\.walletconnect\.org\//);
		expect(urls).toHaveLength(2);
	});
});

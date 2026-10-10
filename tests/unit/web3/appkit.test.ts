import { describe, it, expect } from 'vitest';
import { getClient } from '@wagmi/core';
import { wagmiConfig, getAppMetadata } from '#lib/web3/appkit.js';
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

describe('getAppMetadata', () => {
	it('gives wallets an absolute URL to an icon the build ships', () => {
		// The icon used to be '/favicon.svg': not absolute, and the file was
		// a bundled asset (inlined as a data URI), not one served at that path
		const [icon] = getAppMetadata().icons;

		expect(icon).toBe(new URL('/favicon.svg', window.location.href).href);
		expect(Object.keys(import.meta.glob('/static/*.svg'))).toContain('/static/favicon.svg');
	});
});

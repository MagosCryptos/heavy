import { describe, it, expect, vi, beforeEach } from 'vitest';
import { createAppKit } from '@reown/appkit';
import { createWalletStack, getAppMetadata } from '#lib/web3/appkit.js';

vi.mock('@reown/appkit', () => ({ createAppKit: vi.fn(() => ({ open: vi.fn() })) }));
vi.mock('@reown/appkit-adapter-wagmi', () => ({
	WagmiAdapter: class {
		wagmiConfig = { mock: 'wallet config' };
	}
}));

describe('getAppMetadata', () => {
	it('gives wallets an absolute URL to an icon the build ships', () => {
		// The icon used to be '/favicon.svg': not absolute, and the file was
		// a bundled asset (inlined as a data URI), not one served at that path
		const [icon] = getAppMetadata().icons;

		expect(icon).toBe(new URL('/favicon.svg', window.location.href).href);
		expect(Object.keys(import.meta.glob('/static/*.svg'))).toContain('/static/favicon.svg');
	});
});

describe('createWalletStack', () => {
	beforeEach(() => {
		vi.mocked(createAppKit).mockClear();
	});

	// AppKit's account modal adds Swap, Fund wallet, Send, Receive and
	// Activity unless they are switched off here. A swap's calldata comes from
	// Reown's backend and is signed under this origin, outside sendChecked and
	// the transaction modal, and nothing in the app needs any of them.
	it('turns off every AppKit feature the app does not use', () => {
		createWalletStack();

		const options = vi.mocked(createAppKit).mock.calls[0]?.[0];
		expect(options?.features).toMatchObject({
			swaps: false,
			onramp: false,
			send: false,
			receive: false,
			history: false,
			analytics: false,
			email: false,
			socials: false
		});
	});
});

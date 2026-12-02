// The footer's block number comes over the RPC's WebSocket. The socket is
// routed here, so the heads it pushes are the test's. Every other test opens
// the real one, so a CSP that blocked it would fail them (`watched`).

import { test, expect, env } from './fixtures';

test('shows each block the RPC’s socket pushes, linked to the explorer', async ({
	watched: page
}) => {
	test.skip(!env.PUBLIC_CHAIN_WS_URL, 'no PUBLIC_CHAIN_WS_URL in .env');
	let push: ((blockNumber: number) => void) | undefined;
	await page.routeWebSocket(env.PUBLIC_CHAIN_WS_URL!, (socket) => {
		socket.onMessage((message) => {
			const request = JSON.parse(String(message)) as { id: number; method: string };
			if (request.method !== 'eth_subscribe') {
				socket.send(JSON.stringify({ jsonrpc: '2.0', id: request.id, result: '1' }));
				return;
			}
			socket.send(JSON.stringify({ jsonrpc: '2.0', id: request.id, result: '0xsub' }));
			push = (blockNumber) =>
				socket.send(
					JSON.stringify({
						jsonrpc: '2.0',
						method: 'eth_subscription',
						params: {
							subscription: '0xsub',
							// A head comes with its hash: its number again, here
							result: {
								number: `0x${blockNumber.toString(16)}`,
								hash: `0x${blockNumber.toString(16).padStart(64, '0')}`
							}
						}
					})
				);
		});
	});

	await page.goto('');
	const block = page.locator('.app-footer a', { hasText: /^Block / });
	await expect.poll(() => push !== undefined).toBe(true);
	await expect(block).toHaveCount(0);

	push!(1234567);
	await expect(block).toHaveText('Block 1,234,567');
	await expect(block).toHaveAttribute('href', /\/block\/1234567$/);
	push!(1234568);
	await expect(block).toHaveText('Block 1,234,568');
});

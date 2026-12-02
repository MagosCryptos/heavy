// watchHeads against a real WebSocket server on this machine, speaking the
// little of JSON-RPC a newHeads subscription needs: viem's socket is what is
// under test, not a mock of it. The page's side is jsdom's WebSocket, as in
// a browser.
import { describe, it, expect, afterEach, vi } from 'vitest';
import { watchHeads } from '#lib/internals/web3/heads.js';

/** The server's end of a connection: what of ws's this test uses */
interface ServerSocket {
	readonly readyState: number;
	readonly CLOSED: number;
	send(data: string): void;
	terminate(): void;
	on(event: 'message', listener: (data: unknown) => void): void;
	once(event: 'close', listener: () => void): void;
}

// Under jsdom an import of 'ws' resolves to its browser stub, which has no
// server; require resolves the Node build. Both are untyped here: the
// installed @types/ws (7) and Node types (12) are `export =` modules, which
// this tsconfig can't import by name.
const { createRequire } = (await import('module')) as unknown as {
	createRequire(url: string): (id: string) => unknown;
};
const { WebSocketServer } = createRequire(import.meta.url)('ws') as {
	WebSocketServer: new (options: { port: number; host: string }) => {
		once(event: 'listening', listener: () => void): void;
		on(event: 'connection', listener: (socket: ServerSocket) => void): void;
		address(): { port: number };
		close(callback: () => void): void;
	};
};

// viem waits this long before a reconnect it would make (its default)
const VIEM_RECONNECT_DELAY_MS = 2000;

interface Rpc {
	url: string;
	/** Every connection the server has accepted, in order */
	sockets: ServerSocket[];
	/** Push a new head to every subscription */
	push(blockNumber: number): void;
	close(): Promise<void>;
}

async function startRpc(answer: 'subscribe' | 'refuse' = 'subscribe'): Promise<Rpc> {
	const server = new WebSocketServer({ port: 0, host: '127.0.0.1' });
	await new Promise<void>((resolve) => server.once('listening', resolve));
	const sockets: ServerSocket[] = [];
	const subscribed = new Set<ServerSocket>();
	server.on('connection', (socket) => {
		sockets.push(socket);
		socket.on('message', (data) => {
			const request = JSON.parse(String(data)) as { id: number; method: string };
			if (request.method !== 'eth_subscribe') {
				socket.send(JSON.stringify({ jsonrpc: '2.0', id: request.id, result: true }));
				return;
			}
			if (answer === 'refuse') {
				socket.send(
					JSON.stringify({
						jsonrpc: '2.0',
						id: request.id,
						error: { code: -32601, message: 'the method eth_subscribe does not exist' }
					})
				);
				return;
			}
			subscribed.add(socket);
			socket.send(JSON.stringify({ jsonrpc: '2.0', id: request.id, result: '0xsub' }));
		});
	});
	const { port } = server.address();
	return {
		url: `ws://127.0.0.1:${port}`,
		sockets,
		push(blockNumber) {
			// Its hash is its number again, so a test can tell whose it was handed
			const head = {
				number: `0x${blockNumber.toString(16)}`,
				hash: `0x${blockNumber.toString(16).padStart(64, '0')}`,
				parentHash: '0x00'
			};
			const message = {
				jsonrpc: '2.0',
				method: 'eth_subscription',
				params: { subscription: '0xsub', result: head }
			};
			for (const socket of subscribed) socket.send(JSON.stringify(message));
		},
		close: () => {
			for (const socket of sockets) socket.terminate();
			return new Promise((resolve) => server.close(() => resolve()));
		}
	};
}

const closed = (socket: ServerSocket) =>
	new Promise<void>((resolve) =>
		socket.readyState === socket.CLOSED ? resolve() : socket.once('close', () => resolve())
	);

describe('watchHeads', () => {
	let rpc: Rpc | undefined;
	let stop: (() => void) | undefined;

	afterEach(async () => {
		stop?.();
		stop = undefined;
		await rpc?.close();
		rpc = undefined;
	});

	it('calls back with the number and the hash of each block the socket pushes', async () => {
		rpc = await startRpc();
		const heads: { number: bigint; hash: string }[] = [];
		stop = watchHeads(rpc.url, (head) => heads.push(head), vi.fn());

		await vi.waitFor(() => expect(rpc!.sockets).toHaveLength(1));
		// Pushed once the subscription is answered
		await vi.waitFor(() => {
			rpc!.push(26522197);
			expect(heads.map((head) => head.number)).toContain(26522197n);
		});
		rpc.push(26522198);
		await vi.waitFor(() =>
			expect(heads.at(-1)).toEqual({
				number: 26522198n,
				hash: `0x${(26522198).toString(16).padStart(64, '0')}`
			})
		);
	});

	it('reports a subscription the RPC refuses', async () => {
		rpc = await startRpc('refuse');
		const onError = vi.fn();
		stop = watchHeads(rpc.url, vi.fn(), onError);

		await vi.waitFor(() => expect(onError).toHaveBeenCalled());
		expect(String(onError.mock.calls[0]?.[0]?.message)).toContain('eth_subscribe');
	});

	it('reports a socket the RPC closes, and opens no other', async () => {
		rpc = await startRpc();
		const onError = vi.fn();
		stop = watchHeads(rpc.url, vi.fn(), onError);
		await vi.waitFor(() => expect(rpc!.sockets).toHaveLength(1));

		rpc.sockets[0]!.terminate();
		await vi.waitFor(() => expect(onError).toHaveBeenCalled());
		// Past the moment viem would have reconnected, had it been let
		await new Promise((resolve) => setTimeout(resolve, VIEM_RECONNECT_DELAY_MS + 500));
		expect(rpc.sockets).toHaveLength(1);
	}, 10_000);

	it('closes the socket when stopped', async () => {
		rpc = await startRpc();
		const heads: bigint[] = [];
		stop = watchHeads(rpc.url, (head) => heads.push(head.number), vi.fn());
		await vi.waitFor(() => {
			rpc!.push(1);
			expect(heads).toHaveLength(1);
		});

		stop();
		stop = undefined;
		await closed(rpc.sockets[0]!);
	});

	it('opens no socket to close when stopped after a failure', async () => {
		rpc = await startRpc();
		const onError = vi.fn();
		stop = watchHeads(rpc.url, vi.fn(), onError);
		await vi.waitFor(() => expect(rpc!.sockets).toHaveLength(1));
		rpc.sockets[0]!.terminate();
		await vi.waitFor(() => expect(onError).toHaveBeenCalled());

		stop();
		stop = undefined;
		await new Promise((resolve) => setTimeout(resolve, 500));
		expect(rpc.sockets).toHaveLength(1);
	});
});

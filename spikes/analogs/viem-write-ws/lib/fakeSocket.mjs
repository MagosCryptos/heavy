// A stub of the browser's WebSocket class and the node behind it. viem's
// webSocket transport takes `WebSocket` from `isows`, which under Bun (and in
// a browser) is the global one, so installing the stub as the global before
// the first socket is opened is enough. No port is opened.
import { hex, rpcBlock } from './harness.mjs';

export function installFakeSockets() {
	/** url -> server */
	const servers = new Map();

	class FakeWebSocket {
		static CONNECTING = 0;
		static OPEN = 1;
		static CLOSING = 2;
		static CLOSED = 3;
		CONNECTING = 0;
		OPEN = 1;
		CLOSING = 2;
		CLOSED = 3;
		readyState = 0;
		listeners = { open: new Set(), message: new Set(), error: new Set(), close: new Set() };
		onopen = null;
		onmessage = null;
		onerror = null;
		onclose = null;

		constructor(url) {
			this.url = url;
			this.server = servers.get(url);
			if (!this.server) throw new Error(`no fake server for ${url}`);
			this.server.accept(this);
		}
		addEventListener(type, listener) {
			this.listeners[type].add(listener);
		}
		removeEventListener(type, listener) {
			this.listeners[type].delete(listener);
		}
		emit(type, event = { type }) {
			this[`on${type}`]?.(event);
			for (const listener of [...this.listeners[type]]) listener(event);
		}
		send(data) {
			if (this.readyState !== 1) throw new Error('WebSocket is not open');
			this.server.receive(this, JSON.parse(data));
		}
		/** The client closes: the browser fires `close` afterwards. */
		close() {
			if (this.readyState === 3) return;
			this.readyState = 3;
			this.server.note('client closed the socket');
			setTimeout(() => this.emit('close'), 0);
		}
	}

	globalThis.WebSocket = FakeWebSocket;

	/** A node reachable at `url`. Scripted through its fields and methods. */
	function server(url, { t0 = Date.now() } = {}) {
		const state = {
			url,
			/** false: a connection attempt fails (error, then close). */
			accepting: true,
			/** true: the socket stays open, nothing is answered or pushed. */
			silent: false,
			/** Block numbers eth_getBlockByNumber does not have (answers null). */
			missingBlocks: new Set(),
			sockets: [],
			log: [],
			subscriptions: new Map(),
			nextSubscription: 1,
			head: 100,
			note(event) {
				state.log.push({ t: Date.now() - t0, event });
			},
			accept(socket) {
				state.note(`connection attempt #${state.sockets.length + 1}`);
				state.sockets.push(socket);
				setTimeout(() => {
					if (socket.readyState !== 0) return;
					if (state.accepting) {
						socket.readyState = 1;
						socket.emit('open');
					} else {
						socket.readyState = 3;
						socket.emit('error');
						socket.emit('close');
					}
				}, 1);
			},
			receive(socket, message) {
				state.note(
					`received ${message.method} id=${message.id}${message.method === 'eth_subscribe' ? ` ${JSON.stringify(message.params)}` : ''}`
				);
				if (state.silent) return;
				const reply = (result) =>
					setTimeout(() => {
						if (socket.readyState === 1 && !state.silent)
							socket.emit('message', {
								data: JSON.stringify({ jsonrpc: '2.0', id: message.id, result })
							});
					}, 1);
				switch (message.method) {
					case 'eth_subscribe': {
						const id = `0x5b${state.nextSubscription++}`;
						state.subscriptions.set(id, socket);
						return reply(id);
					}
					case 'eth_unsubscribe':
						state.subscriptions.delete(message.params[0]);
						return reply(true);
					case 'net_version':
						return reply('1');
					case 'eth_chainId':
						return reply('0x1');
					case 'eth_blockNumber':
						return reply(hex(state.head));
					case 'eth_getBlockByNumber': {
						const number =
							message.params[0] === 'latest' ? state.head : Number(BigInt(message.params[0]));
						return reply(state.missingBlocks.has(number) ? null : rpcBlock(number));
					}
					default:
						return reply(null);
				}
			},
			/** A new head: pushed to every live newHeads subscription. */
			mine() {
				state.head++;
				let pushed = 0;
				if (!state.silent)
					for (const [id, socket] of state.subscriptions) {
						if (socket.readyState !== 1) continue;
						pushed++;
						socket.emit('message', {
							data: JSON.stringify({
								jsonrpc: '2.0',
								method: 'eth_subscription',
								params: { subscription: id, result: { number: hex(state.head) } }
							})
						});
					}
				state.note(`block ${state.head} mined, pushed to ${pushed} subscription(s)`);
			},
			/** The node closes every connection. `withError`: as a broken network does. */
			drop({ withError = false } = {}) {
				state.note(`server drops the connection${withError ? ' (error, then close)' : ' (close)'}`);
				for (const socket of state.sockets) {
					if (socket.readyState === 3) continue;
					socket.readyState = 3;
					if (withError) socket.emit('error');
					socket.emit('close');
				}
				state.subscriptions.clear();
			},
			attempts() {
				return state.log.filter((entry) => entry.event.startsWith('connection attempt'));
			}
		};
		servers.set(url, state);
		return state;
	}

	return { server };
}

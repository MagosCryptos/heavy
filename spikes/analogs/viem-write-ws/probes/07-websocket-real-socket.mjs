// A cross-check of probe 06 with a real socket instead of the stub: Bun's own
// WebSocket client against a WebSocket server on 127.0.0.1 (loopback only, a
// port the system picks), in real time with the transport's delays shortened.
// It checks only what the stub could have got wrong: what onError is handed
// when the node closes the connection, that the subscription is sent again
// after the reconnect, that the gap is not fetched, and that the attempts stop.
import { createPublicClient, webSocket } from 'viem';
import { mainnet } from 'viem/chains';

import { describeError, header, hex, say, section } from '../lib/harness.mjs';

header('07-websocket-real-socket', 'viem', 'isows');
if (typeof Bun === 'undefined') {
	say('skipped: needs Bun (Bun.serve)');
	process.exit(0);
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const consoleErrors = [];
console.error = (...args) => consoleErrors.push(args);

function startNode(port = 0) {
	const node = {
		received: [],
		sockets: new Set(),
		subscriptions: new Map(),
		head: 100,
		next: 1,
		upgrades: 0
	};
	node.server = Bun.serve({
		port,
		hostname: '127.0.0.1',
		fetch(request, server) {
			node.upgrades++;
			if (server.upgrade(request)) return;
			return new Response('not a socket', { status: 400 });
		},
		websocket: {
			open(socket) {
				node.sockets.add(socket);
			},
			close(socket) {
				node.sockets.delete(socket);
			},
			message(socket, data) {
				const message = JSON.parse(data);
				node.received.push(message.method);
				if (message.method === 'eth_subscribe') {
					const id = `0x5b${node.next++}`;
					node.subscriptions.set(id, socket);
					socket.send(JSON.stringify({ jsonrpc: '2.0', id: message.id, result: id }));
				} else
					socket.send(
						JSON.stringify({
							jsonrpc: '2.0',
							id: message.id,
							result: message.method === 'eth_blockNumber' ? hex(node.head) : '1'
						})
					);
			}
		}
	});
	node.mine = () => {
		node.head++;
		for (const [id, socket] of node.subscriptions)
			if (node.sockets.has(socket))
				socket.send(
					JSON.stringify({
						jsonrpc: '2.0',
						method: 'eth_subscription',
						params: { subscription: id, result: { number: hex(node.head) } }
					})
				);
	};
	node.dropAll = () => {
		for (const socket of node.sockets) socket.terminate();
		node.subscriptions.clear();
	};
	return node;
}

section('A. the node kills the connection, then accepts again (reconnect delay set to 200 ms)');
{
	const node = startNode();
	const url = `ws://127.0.0.1:${node.server.port}`;
	const client = createPublicClient({
		chain: mainnet,
		transport: webSocket(url, { reconnect: { delay: 200 } })
	});
	const blocks = [];
	const errors = [];
	const unwatch = client.watchBlockNumber({
		onBlockNumber: (n, prev) => blocks.push(`${n} (prev ${prev})`),
		onError: (error) =>
			errors.push(
				error instanceof Error ? describeError(error) : `a plain event {type:'${error?.type}'}`
			)
	});
	await sleep(100);
	node.mine();
	await sleep(50);
	node.dropAll();
	await sleep(50);
	node.mine(); // mined while the socket is down
	await sleep(400);
	node.mine();
	await sleep(100);
	say(
		`upgrades the node saw: ${node.upgrades}; eth_subscribe requests: ${node.received.filter((method) => method === 'eth_subscribe').length}`
	);
	say(`blocks delivered: ${blocks.join(', ')}`);
	say(`onError calls: ${errors.join('; ')}`);
	say(
		`requests to fetch the gap: ${node.received.filter((method) => method.startsWith('eth_getBlock') || method === 'eth_blockNumber').length}`
	);
	unwatch();
	await sleep(50);
	node.server.stop(true);
}

section('B. the node goes away for good (reconnect: 5 attempts by default, delay set to 100 ms)');
{
	const node = startNode();
	const port = node.server.port;
	const client = createPublicClient({
		chain: mainnet,
		transport: webSocket(`ws://127.0.0.1:${port}`, { reconnect: { delay: 100 } })
	});
	const blocks = [];
	const errors = [];
	client.watchBlockNumber({
		onBlockNumber: (n) => blocks.push(n),
		onError: (error) =>
			errors.push(error instanceof Error ? (error.name ?? 'Error') : `event:${error?.type}`)
	});
	await sleep(100);
	node.mine();
	await sleep(50);
	node.server.stop(true);
	await sleep(1_500);
	const kinds = {};
	for (const kind of errors) kinds[kind] = (kinds[kind] ?? 0) + 1;
	say(
		`onError calls after the node went away: ${JSON.stringify(kinds)}; console.error calls: ${consoleErrors.length} (${[...new Set(consoleErrors.map((args) => args.map((arg) => arg?.constructor?.name + ':' + (arg?.type ?? arg?.message ?? '')).join(',')))].join(' | ')})`
	);
	// The node comes back on the same port: is anything still trying?
	const back = startNode(port);
	await sleep(1_000);
	back.mine();
	await sleep(100);
	say(
		`the node is back on the same port for 1 s: upgrades it saw=${back.upgrades}; blocks delivered since=${blocks.length - 1}`
	);
	back.server.stop(true);
}
process.exit(0);

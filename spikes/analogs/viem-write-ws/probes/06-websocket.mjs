// Questions 6 and 7 (S1): viem's webSocket transport and watchBlockNumber /
// watchBlocks over it, against a stubbed WebSocket class on a virtual clock:
// keep-alive, reconnect, what happens to a subscription across a reconnect, a
// socket that is open but silent, and what onError is handed.
import { createPublicClient, webSocket } from 'viem';
import { mainnet } from 'viem/chains';

import { installFakeSockets } from '../lib/fakeSocket.mjs';
import {
	describeError,
	fakeNode,
	follow,
	header,
	installClock,
	nodeTransport,
	runUntilSettled,
	say,
	section
} from '../lib/harness.mjs';

const { server: makeServer } = installFakeSockets();
// The transport imports `isows` on first use; loading it here keeps that file
// read out of the first scenario's virtual time. The stub is already global.
const isows = await import('isows');
const clock = installClock();
header('06-websocket', 'viem', 'isows');
console.log(
	`  (the WebSocket class isows hands viem is the stub: ${isows.WebSocket === globalThis.WebSocket && isows.WebSocket.name === 'FakeWebSocket'})`
);

const consoleErrors = [];
console.error = (...args) =>
	consoleErrors.push(args.map((arg) => arg?.name ?? arg?.type ?? String(arg)).join(' '));

let scenarioCount = 0;
/** A fresh url per scenario: viem keeps one socket client per url and options. */
function setup(transportOptions) {
	const url = `ws://fake-${++scenarioCount}`;
	const t0 = Date.now();
	const server = makeServer(url, { t0 });
	const client = createPublicClient({
		chain: mainnet,
		transport: webSocket(url, transportOptions)
	});
	const seen = [];
	const errors = [];
	const now = () => Date.now() - t0;
	const watch = (extra = {}) =>
		client.watchBlockNumber({
			onBlockNumber: (blockNumber, prev) =>
				seen.push(`t=${now()} onBlockNumber(${blockNumber}, prev=${prev})`),
			onError: (error) => errors.push(`t=${now()} onError(${describeErrorKind(error)})`),
			...extra
		});
	consoleErrors.length = 0;
	return { url, server, client, seen, errors, now, watch };
}
function describeErrorKind(error) {
	if (error && typeof error === 'object' && 'type' in error && !('message' in error))
		return `a plain event {type:'${error.type}'}`;
	return describeError(error);
}
const printServer = (server, filter = () => true) => {
	for (const entry of server.log.filter(filter))
		say(`  server t=${String(entry.t).padStart(6)} ${entry.event}`);
};
/**
 * Lets the socket open and the subscription land. The transport imports
 * `isows` dynamically, which needs turns of the real event loop, not of the
 * virtual clock.
 */
async function opened() {
	for (let i = 0; i < 5; i++) {
		await new Promise((resolve) => setImmediate(resolve));
		await clock.tickAsync(1);
	}
}
/** Mines a block every 12 s until `until` ms. */
async function runBlocks(server, now, until) {
	while (now() < until) {
		const next = Math.min(until, (Math.floor(now() / 12_000) + 1) * 12_000);
		await clock.tickAsync(next - now());
		if (now() % 12_000 === 0) server.mine();
		await clock.tickAsync(0);
	}
}

// ---------------------------------------------------------------------------
section('A. defaults, a healthy node, 65 s: the keep-alive');
{
	const s = setup();
	const unwatch = s.watch();
	await opened();
	await runBlocks(s.server, s.now, 65_000);
	printServer(s.server, (entry) => !entry.event.startsWith('block'));
	say(`blocks delivered: ${s.seen.join('; ')}`);
	say(
		`onError calls: ${s.errors.length}; eth_blockNumber or eth_getBlockByNumber requests: ${s.server.log.filter((entry) => /eth_blockNumber|eth_getBlock/.test(entry.event)).length}`
	);
	unwatch();
	await clock.tickAsync(10);
}

section('B. the socket stays open but the node goes silent at t=25 s, for ten minutes');
{
	const s = setup();
	s.watch();
	await opened();
	await runBlocks(s.server, s.now, 25_000);
	s.server.silent = true;
	s.server.note('node goes silent (socket still open)');
	await runBlocks(s.server, s.now, 625_000);
	say(`blocks delivered: ${s.seen.join('; ')}`);
	say(`blocks the node mined in silence: ${s.server.head - 102}`);
	say(
		`keep-alive pings sent into the silence: ${s.server.log.filter((entry) => entry.t > 25_000 && entry.event.startsWith('received net_version')).length}`
	);
	say(
		`onError calls: ${s.errors.length}; connection attempts in all: ${s.server.attempts().length}; socket.readyState: ${s.server.sockets[0].readyState} (1 = OPEN)`
	);
	const asked = Date.now();
	const request = await runUntilSettled(
		clock,
		follow(s.client.getBlockNumber({ cacheTime: 0 })),
		60_000,
		500
	);
	say(
		`a request over the silent socket: ${request.status} after ${request.at - asked} ms: ${describeError(request.error)}; times it was sent: ${s.server.log.filter((entry) => entry.event.startsWith('received eth_blockNumber')).length}`
	);
	await clock.tickAsync(30_000);
	say(
		`after that timeout: connection attempts in all: ${s.server.attempts().length}; onError calls: ${s.errors.length}`
	);
}

section('C. the node closes the connection at t=40 s and accepts again at once');
{
	const s = setup();
	s.watch();
	await opened();
	await runBlocks(s.server, s.now, 40_000);
	s.server.drop();
	await clock.tickAsync(1_000);
	s.server.mine(); // block 104, mined while the socket is down
	await runBlocks(s.server, s.now, 61_000);
	printServer(
		s.server,
		(entry) => entry.t >= 40_000 && !entry.event.startsWith('received net_version')
	);
	say(`onError calls: ${s.errors.join('; ') || 'none'}`);
	say(`blocks delivered: ${s.seen.join('; ')}`);
	say(
		`requests made to fetch the gap: ${s.server.log.filter((entry) => /eth_blockNumber|eth_getBlock/.test(entry.event)).length}`
	);
}

section('C2. the same, the connection breaks as a network does (error, then close)');
{
	const s = setup();
	s.watch();
	await opened();
	await runBlocks(s.server, s.now, 40_000);
	s.server.drop({ withError: true });
	await runBlocks(s.server, s.now, 61_000);
	say(`onError calls: ${s.errors.join('; ') || 'none'}`);
	say(
		`blocks delivered after it: ${s.seen.filter((line) => Number(line.slice(2, line.indexOf(' '))) > 40_000).join('; ')}`
	);
}

section('D. the node closes the connection at t=40 s and refuses connections until t=70 s');
{
	const s = setup();
	const unwatch = s.watch();
	await opened();
	await runBlocks(s.server, s.now, 40_000);
	s.server.accepting = false;
	s.server.drop();
	await runBlocks(s.server, s.now, 70_000);
	s.server.accepting = true;
	s.server.note('node accepts connections again');
	await runBlocks(s.server, s.now, 600_000);
	printServer(
		s.server,
		(entry) => entry.t >= 40_000 && entry.t <= 71_000 && !entry.event.startsWith('block')
	);
	say(
		`connection attempts between t=70 s and t=600 s: ${s.server.attempts().filter((entry) => entry.t > 70_000).length}; keep-alive pings in that time: ${s.server.log.filter((entry) => entry.t > 70_000 && entry.event.startsWith('received net_version')).length}`
	);
	say(`onError calls (${s.errors.length}): ${s.errors.join('; ')}`);
	say(
		`console.error calls by viem (${consoleErrors.length}): ${[...new Set(consoleErrors)].join(', ')}`
	);
	say(
		`blocks delivered after t=40 s: ${s.seen.filter((line) => Number(line.slice(2, line.indexOf(' '))) > 40_000).length} of ${s.server.head - 103} mined`
	);

	const second = [];
	const unwatchSecond = s.client.watchBlockNumber({
		onBlockNumber: (n) => second.push(n),
		onError: () => {}
	});
	await opened();
	await runBlocks(s.server, s.now, 640_000);
	say(
		`a SECOND watchBlockNumber on the same client, the first not unwatched: connection attempts since=${s.server.attempts().filter((entry) => entry.t > 600_000).length} blocks delivered=${second.length}`
	);
	unwatch();
	unwatchSecond();
	await clock.tickAsync(10);
	const third = [];
	s.client.watchBlockNumber({ onBlockNumber: (n) => third.push(n), onError: () => {} });
	await opened();
	await runBlocks(s.server, s.now, 680_000);
	say(
		`both unwatched, then a third: connection attempts since=${s.server.attempts().filter((entry) => entry.t > 640_000).length} blocks delivered=${third.join(', ')}`
	);
}

section('E. reconnect: false, the node closes the connection at t=40 s');
{
	const s = setup({ reconnect: false });
	s.watch();
	await opened();
	await runBlocks(s.server, s.now, 40_000);
	s.server.drop();
	await runBlocks(s.server, s.now, 120_000);
	say(`onError calls: ${s.errors.join('; ') || 'none'}`);
	say(
		`connection attempts in all: ${s.server.attempts().length}; blocks delivered after t=40 s: ${s.seen.filter((line) => Number(line.slice(2, line.indexOf(' '))) > 40_000).length}`
	);
}

section('F. options: keepAlive { interval: 5 s }, reconnect { attempts: 2, delay: 500 }');
{
	const s = setup({ keepAlive: { interval: 5_000 }, reconnect: { attempts: 2, delay: 500 } });
	s.watch();
	await opened();
	await runBlocks(s.server, s.now, 12_000);
	say(
		`pings in the first 12 s: ${s.server.log
			.filter((entry) => entry.event.startsWith('received net_version'))
			.map((entry) => `t=${entry.t}`)
			.join(', ')}`
	);
	s.server.accepting = false;
	s.server.drop();
	await runBlocks(s.server, s.now, 60_000);
	say(
		`connection attempts after the drop at t=12000: ${s.server
			.attempts()
			.filter((entry) => entry.t > 12_000)
			.map((entry) => `t=${entry.t}`)
			.join(', ')}`
	);
}

section('G. watchBlocks over the socket: the head is pushed before the node can serve the block');
{
	const s = setup();
	const blocks = [];
	s.client.watchBlocks({
		onBlock: (block, prev) =>
			blocks.push(
				`onBlock(${block === undefined ? 'undefined' : `block ${block.number}`}, prev=${prev === undefined ? 'undefined' : `block ${prev.number}`})`
			),
		onError: (error) => blocks.push(`onError(${describeError(error)})`)
	});
	await opened();
	await runBlocks(s.server, s.now, 12_000);
	s.server.missingBlocks.add(102);
	await runBlocks(s.server, s.now, 36_000);
	await clock.tickAsync(100);
	say(`calls: ${blocks.join('; ')}`);
	say(
		`eth_getBlockByNumber requests: ${s.server.log.filter((entry) => entry.event.startsWith('received eth_getBlockByNumber')).length} (one per pushed head, none repeated)`
	);
}

section('H. for comparison, the polling watcher when eth_blockNumber fails');
{
	const t0 = Date.now();
	let failing = false;
	let head = 100;
	const node = fakeNode({
		eth_blockNumber: () => {
			if (failing) throw new Error('fetch failed');
			return `0x${(head++).toString(16)}`;
		}
	});
	const client = createPublicClient({ chain: mainnet, transport: nodeTransport(node) });
	const calls = [];
	client.watchBlockNumber({
		onBlockNumber: (n) => calls.push(`t=${Date.now() - t0} block ${n}`),
		onError: (error) => calls.push(`t=${Date.now() - t0} onError(${describeError(error)})`)
	});
	await clock.tickAsync(4_100);
	failing = true;
	await clock.tickAsync(8_000);
	failing = false;
	await clock.tickAsync(8_000);
	say(`calls: ${calls.join('; ')}`);
}

section('I. waitForTransactionReceipt on a client whose transport is the socket');
{
	const s = setup();
	const wait = follow(
		s.client.waitForTransactionReceipt({ hash: `0x${'aa'.repeat(32)}`, timeout: 13_000 })
	);
	await opened();
	await runBlocks(s.server, s.now, 14_000);
	const count = (method) =>
		s.server.log.filter((entry) => entry.event.startsWith(`received ${method} `)).length;
	say(
		`in 13 s over the socket: eth_subscribe=${count('eth_subscribe')} eth_blockNumber=${count('eth_blockNumber')} at t=[${s.server.log
			.filter((entry) => entry.event.startsWith('received eth_blockNumber'))
			.map((entry) => entry.t)
			.join(', ')}]; the wait: ${wait.status} (${describeError(wait.error)})`
	);
}

clock.uninstall();

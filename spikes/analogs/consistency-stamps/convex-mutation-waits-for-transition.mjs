// PROBE convex-mutation-waits-for-transition
// convex@1.51.0, BaseConvexClient driven through a fake WebSocket (no network).
// Shows: (1) a mutation's promise is held until a Transition whose endVersion.ts
// reaches the ts in its MutationResponse; (2) the optimistic update is dropped in
// that same Transition; (3) all query results change in one callback that names
// one timestamp; (4) a Transition whose startVersion is not the version held is
// refused; (5) on reconnect the client tells the server the newest ts it has seen.
import { BaseConvexClient } from 'convex/browser';
import { makeFunctionReference } from 'convex/server';

const log = (...a) => console.log(...a);
log('PROBE convex-mutation-waits-for-transition');

/** u64 as the wire encodes it: 8 bytes little-endian, base64. */
function ts(n) {
	const b = Buffer.alloc(8);
	b.writeBigUInt64LE(BigInt(n));
	return b.toString('base64');
}
function readTs(encoded) {
	return Buffer.from(encoded, 'base64').readBigUInt64LE().toString();
}

const sockets = [];
class FakeWebSocket {
	static CONNECTING = 0;
	static OPEN = 1;
	static CLOSING = 2;
	static CLOSED = 3;
	constructor(url) {
		this.url = url;
		this.readyState = 0;
		this.sent = [];
		sockets.push(this);
	}
	send(data) {
		this.sent.push(JSON.parse(data));
	}
	close() {
		this.readyState = 3;
	}
	open() {
		this.readyState = 1;
		this.onopen?.();
	}
	deliver(message) {
		return this.onmessage?.({ data: JSON.stringify(message) });
	}
}

const transitions = [];
const client = new BaseConvexClient(
	'https://probe.invalid',
	(updatedQueryTokens) => transitions.push(updatedQueryTokens.length),
	{
		webSocketConstructor: FakeWebSocket,
		skipConvexDeploymentUrlCheck: true,
		unsavedChangesWarning: false,
		logger: false
	}
);
client.addOnTransitionHandler((t) => {
	log(
		`  onTransition: timestamp=${t.timestamp.toString()} queries=${t.queries.length} reflectedMutations=[${t.reflectedMutations.map((m) => m.requestId)}]`
	);
});

const listRef = makeFunctionReference('messages:list');
const countRef = makeFunctionReference('messages:count');
client.subscribe('messages:list', {});
client.subscribe('messages:count', {});

const ws = sockets[0];
ws.open();
log('1. client messages on open:', ws.sent.map((m) => m.type).join(', '));
const connect = ws.sent.find((m) => m.type === 'Connect');
log('   Connect.maxObservedTimestamp on first connect:', connect.maxObservedTimestamp ?? 'absent');

const v = (querySet, t) => ({ querySet, ts: ts(t), identity: 0 });
ws.deliver({
	type: 'Transition',
	startVersion: v(0, 0),
	endVersion: v(1, 5),
	modifications: [
		{ type: 'QueryUpdated', queryId: 0, value: ['a'], logLines: [], journal: null },
		{ type: 'QueryUpdated', queryId: 1, value: 1, logLines: [], journal: null }
	]
});
log(
	'2. after Transition to ts=5: list =',
	JSON.stringify(client.localQueryResult('messages:list', {})),
	'count =',
	client.localQueryResult('messages:count', {})
);

let settled = 'pending';
const mutation = client
	.mutation(
		'messages:send',
		{ body: 'b' },
		{
			optimisticUpdate: (store) => {
				const list = store.getQuery(listRef, {}) ?? [];
				store.setQuery(listRef, {}, [...list, 'b (optimistic)']);
				store.setQuery(countRef, {}, (store.getQuery(countRef, {}) ?? 0) + 1);
			}
		}
	)
	.then((r) => {
		settled = `resolved with ${JSON.stringify(r)}`;
	});
const sentMutation = ws.sent.find((m) => m.type === 'Mutation');
log('3. mutation sent, requestId =', sentMutation.requestId);
log(
	'   optimistic: list =',
	JSON.stringify(client.localQueryResult('messages:list', {})),
	'count =',
	client.localQueryResult('messages:count', {})
);

ws.deliver({
	type: 'MutationResponse',
	requestId: sentMutation.requestId,
	success: true,
	result: 'ok',
	ts: ts(10),
	logLines: []
});
await Promise.resolve();
await new Promise((r) => setTimeout(r, 5));
log('4. after MutationResponse{success, ts=10}: promise is', settled);
log('   list still optimistic =', JSON.stringify(client.localQueryResult('messages:list', {})));

ws.deliver({
	type: 'Transition',
	startVersion: v(1, 5),
	endVersion: v(1, 8),
	modifications: [{ type: 'QueryUpdated', queryId: 1, value: 1, logLines: [], journal: null }]
});
await new Promise((r) => setTimeout(r, 5));
log('5. after Transition to ts=8 (older than the mutation): promise is', settled);
log(
	'   list =',
	JSON.stringify(client.localQueryResult('messages:list', {})),
	'count =',
	client.localQueryResult('messages:count', {})
);

ws.deliver({
	type: 'Transition',
	startVersion: v(1, 8),
	endVersion: v(1, 10),
	modifications: [
		{ type: 'QueryUpdated', queryId: 0, value: ['a', 'b'], logLines: [], journal: null },
		{ type: 'QueryUpdated', queryId: 1, value: 2, logLines: [], journal: null }
	]
});
await mutation;
log('6. after Transition to ts=10: promise is', settled);
log(
	'   list =',
	JSON.stringify(client.localQueryResult('messages:list', {})),
	'count =',
	client.localQueryResult('messages:count', {})
);

log('   getMaxObservedTimestamp() =', client.getMaxObservedTimestamp()?.toString());

let refused = 'accepted';
try {
	ws.deliver({
		type: 'Transition',
		startVersion: v(1, 9),
		endVersion: v(1, 12),
		modifications: []
	});
} catch (e) {
	refused = `threw: ${e.message}`;
}
log('7. a Transition that starts at ts=9 while the client holds ts=10:', refused);
log(
	'   getMaxObservedTimestamp() after the refused Transition (its endVersion.ts was 12) =',
	client.getMaxObservedTimestamp()?.toString()
);

// 8. the connection drops: the next Connect carries the newest ts seen
ws.readyState = 3;
ws.onclose?.({ code: 1006, reason: 'probe', wasClean: false });
const deadline = Date.now() + 4000;
while (sockets.length < 2 && Date.now() < deadline) await new Promise((r) => setTimeout(r, 20));
if (sockets.length < 2) {
	log('8. no reconnect within 4 s (backoff longer than the probe waits)');
} else {
	const ws2 = sockets[1];
	ws2.open();
	const connect2 = ws2.sent.find((m) => m.type === 'Connect');
	log(
		'8. reconnect: Connect.maxObservedTimestamp =',
		connect2.maxObservedTimestamp ? readTs(connect2.maxObservedTimestamp) : 'absent',
		'; then',
		ws2.sent
			.slice(1)
			.map((m) => m.type)
			.join(', ')
	);
	log(
		'   query results held across the reconnect until the next Transition: list =',
		JSON.stringify(client.localQueryResult('messages:list', {}))
	);
}

// The fake socket never reports its close, which client.close() waits for: leave without it.
process.exit(0);

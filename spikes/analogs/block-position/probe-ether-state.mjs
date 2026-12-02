// ether-state 0.3.1: what block a watched call is read at and what the watcher
// does when the node does not have that block. The watcher (dist/esm/rpc/watch.js,
// not in the package's exports map, so imported by file path) is handed a fake
// client: a stream of heads and a call() that records the block it is asked at.
// readFailurePolicy is the package's public export. No network.
import { Effect, Stream } from 'effect';
import { readFailurePolicy } from 'ether-state';
import { callChanges } from './node_modules/ether-state/dist/esm/rpc/watch.js';

console.log('PROBE ether-state');
setTimeout(() => {
	console.log('TIMEOUT: the probe did not end in 8 s');
	process.exit(1);
}, 8000);

const head = (number, hash) => ({
	number,
	hash,
	parentHash: null,
	timestamp: 0n,
	observedAt: 0,
	source: { endpoint: 'fake', transport: 'ws' }
});
const show = (v) => JSON.stringify(v, (_, x) => (typeof x === 'bigint' ? `${x}n` : x));

// --- A. the block a watched call names ----------------------------------------
{
	const asked = [];
	const client = {
		// head 100, then 30 ms later heads 101, 102 and 103 in the same instant
		watchBlocks: () =>
			Stream.fromIterable([head(100n, '0xaaa'), head(101n, '0xbbb')]).pipe(
				Stream.mapEffect((h) => Effect.sleep(30).pipe(Effect.as(h))),
				Stream.concat(Stream.fromIterable([head(102n, '0xccc'), head(103n, '0xddd')]))
			),
		call: (read) => {
			asked.push(read.block);
			return Effect.succeed('0x' + read.block.blockHash.slice(-2));
		}
	};
	const out = await Effect.runPromise(
		callChanges(client, {
			transaction: { to: '0xaa', data: '0x18160ddd' },
			decode: Effect.succeed
		}).pipe(Stream.runCollect)
	);
	console.log(
		'A heads pushed: 100 (0xaaa); 30 ms later 101 (0xbbb), 102 (0xccc) and 103 (0xddd) in the same instant'
	);
	for (const b of asked) console.log('A call() was asked at block:', show(b));
	for (const item of out)
		console.log(
			'A emitted:',
			show({ value: item.value, block: { number: item.block.number, hash: item.block.hash } })
		);
}

// --- B. the node does not have the head's block yet -----------------------------
{
	const asked = [];
	let subscriptions = 0;
	const started = Date.now();
	const client = {
		// each (re)subscription sees the head current at that moment
		watchBlocks: () =>
			Stream.suspend(() =>
				Stream.fromIterable(subscriptions++ === 0 ? [head(100n, '0xaaa')] : [head(101n, '0xbbb')])
			),
		call: (read) => {
			asked.push(`${read.block.blockHash} @${Math.round((Date.now() - started) / 100) * 100}ms`);
			return read.block.blockHash === '0xaaa'
				? Effect.fail({ _tag: 'RpcError', code: -32000, message: 'header not found' })
				: Effect.succeed('0x02');
		}
	};
	const out = await Effect.runPromise(
		callChanges(client, {
			transaction: { to: '0xaa', data: '0x18160ddd' },
			decode: Effect.succeed
		}).pipe(Stream.take(1), Stream.runCollect)
	);
	console.log(
		'B head 100 (0xaaa) answers "header not found"; by the time of the retry the head is 101 (0xbbb)'
	);
	console.log('B calls made:', show(asked), '| subscriptions to heads:', subscriptions);
	for (const item of out)
		console.log(
			'B emitted:',
			show({ value: item.value, block: { number: item.block.number, hash: item.block.hash } })
		);
}

// --- C. how a failed read is classified -------------------------------------------
{
	const rpc = (message, code = -32000) => ({ _tag: 'RpcError', code, message });
	for (const [label, error] of [
		['"header not found"', rpc('header not found')],
		['"unknown block"', rpc('unknown block')],
		['"block not found"', rpc('block not found')],
		['"hash is not currently canonical"', rpc('hash is not currently canonical')],
		['"missing trie node …"', rpc('missing trie node abc')],
		['"execution reverted"', rpc('execution reverted', 3)],
		["BlockUnavailable (the client's own tag)", { _tag: 'BlockUnavailable' }]
	])
		console.log(`C ${label} ->`, readFailurePolicy(error));
}
process.exit(0);

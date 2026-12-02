// Q5: a node that answers from an older block, or does not have the block yet.
import { createPublicClient, fallback } from 'viem';
import { mainnet } from 'viem/chains';
import { abi, alice, makeNode, say, show, sleep, token } from './lib.mjs';

say('PROBE 05-lagging');

const call = { abi, address: token, functionName: 'balanceOf', args: [alice] };
const headerNotFound = () => Object.assign(new Error('header not found'), { code: -32000 });

// --- 1. "header not found" on a call that names a block ----------------------
{
	const node = makeNode({ name: 'node' });
	node.intercept = ({ method }) => {
		if (method === 'eth_call') throw headerNotFound();
	};
	const client = createPublicClient({ chain: mainnet, transport: node.transport() });
	const started = Date.now();
	const error = await client.readContract({ ...call, blockNumber: 20_000_000n }).catch((e) => e);
	say(
		'1 a node answers -32000 "header not found":',
		node.count('eth_call'),
		'eth_call sent in',
		Date.now() - started,
		'ms, then it throws',
		error.name,
		'<-',
		error.walk((e) => e.code === -32000)?.name,
		'| details:',
		error.details
	);
}

// --- 2. what is retried: the defaults -----------------------------------------
for (const [label, code] of [
	['-32603 internal error', -32603],
	['-32005 limit exceeded', -32005],
	['-32001 resource not found', -32001],
	['-32002 resource unavailable', -32002],
	['an error with no code', undefined]
]) {
	const node = makeNode({ name: 'node' });
	const times = [];
	node.intercept = ({ method }) => {
		if (method !== 'eth_call') return;
		times.push(Date.now());
		throw code === undefined
			? new Error('socket hang up')
			: Object.assign(new Error(label), { code });
	};
	const client = createPublicClient({ chain: mainnet, transport: node.transport() });
	await client.readContract(call).catch(() => {});
	say(
		`2 ${label}:`,
		node.count('eth_call'),
		'eth_call, gaps (ms)',
		show(times.slice(1).map((t, i) => Math.round((t - times[i]) / 50) * 50))
	);
}

// --- 3. a head that goes backwards --------------------------------------------
{
	const node = makeNode({ name: 'node', head: 200n });
	const client = createPublicClient({ cacheTime: 0, chain: mainnet, transport: node.transport() });
	const first = await client.getBlockNumber();
	node.head = 198n;
	const second = await client.getBlockNumber();
	say(
		'3 getBlockNumber, then the node answers from an older block:',
		show([first, second]),
		'(handed out as it came)'
	);
	node.answerWithHead = true;
	node.head = 200n;
	const a = await client.readContract(call);
	node.head = 198n;
	const b = await client.readContract(call);
	say(
		'3 the same readContract at latest, the node at 200 then at 198: answers from blocks',
		show([a, b]),
		'(no error, no mark)'
	);
}

// --- 4. fallback: two nodes with different heads ------------------------------
{
	const fresh = makeNode({ name: 'fresh', head: 200n });
	const stale = makeNode({ name: 'stale', head: 190n });
	stale.answerWithHead = fresh.answerWithHead = true;
	const client = createPublicClient({
		chain: mainnet,
		transport: fallback([stale.transport(), fresh.transport()])
	});
	const answer = await client.readContract(call);
	say(
		'4 fallback([stale, fresh]) reads from block',
		show(answer),
		'| asked stale',
		stale.log.map((r) => r.method).join(','),
		'| asked fresh',
		fresh.log.map((r) => r.method).join(',') || 'nothing'
	);
}
{
	// the first node does not have the block the call names
	const fresh = makeNode({ name: 'fresh', head: 200n });
	const stale = makeNode({ name: 'stale', head: 190n });
	fresh.answerWithHead = true;
	stale.intercept = ({ method }) => {
		if (method === 'eth_call') throw headerNotFound();
	};
	const client = createPublicClient({
		chain: mainnet,
		transport: fallback([stale.transport(), fresh.transport()])
	});
	const answer = await client.readContract({ ...call, blockNumber: 20_000_000n });
	say(
		'4 fallback, the first node says "header not found": answer from block',
		show(answer),
		'| eth_call to stale',
		stale.count('eth_call'),
		', to fresh',
		fresh.count('eth_call')
	);
}
{
	// rank: what it asks, and whether a lagging head moves a node down
	const fresh = makeNode({ name: 'fresh', head: 200n });
	const stale = makeNode({ name: 'stale', head: 190n });
	stale.answerWithHead = fresh.answerWithHead = true;
	fresh.delay = 15; // the up-to-date node is the slower one
	const client = createPublicClient({
		chain: mainnet,
		transport: fallback([fresh.transport(), stale.transport()], {
			rank: { interval: 20, sampleCount: 3 }
		})
	});
	await sleep(120);
	const pings = [...new Set([...fresh.log, ...stale.log].map((r) => r.method))];
	fresh.reset();
	stale.reset();
	const answer = await client.readContract(call);
	say(
		'4 rank on: the methods it pinged the nodes with:',
		show(pings),
		'| then a read went to',
		stale.count('eth_call') ? 'stale' : 'fresh',
		'and came from block',
		show(answer),
		'(the faster node wins, ten blocks behind)'
	);
}
// rank keeps a timer running for as long as the process lives
process.exit(0);

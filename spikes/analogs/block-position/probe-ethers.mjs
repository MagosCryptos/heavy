// ethers 6.17.0: the block tag a read is sent with, the 250 ms sharing of identical
// requests, the polling 'block' subscriber against a node that goes back, and
// FallbackProvider with one backend behind. Mock transport (a JsonRpcApiProvider
// whose _send answers from a table); no network.
import { JsonRpcApiProvider, FallbackProvider, Network } from 'ethers';

console.log('PROBE ethers');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const hex = (n) => '0x' + n.toString(16);
const ADDR = '0x00000000000000000000000000000000000000aa';

class MockNode extends JsonRpcApiProvider {
	constructor(name, options = {}) {
		super(Network.from(1), { staticNetwork: Network.from(1), batchMaxCount: 1, ...options });
		this.name = name;
		this.head = 100;
		this.log = [];
	}
	async _send(payload) {
		const one = Array.isArray(payload) ? payload[0] : payload;
		this.log.push(`${one.method} ${JSON.stringify(one.params)}`);
		let result;
		if (one.method === 'eth_blockNumber')
			result = hex(typeof this.head === 'function' ? this.head() : this.head);
		else if (one.method === 'eth_chainId') result = '0x1';
		// the "state" a call reads is the head of the node that answers, so a stale answer is visible
		else if (one.method === 'eth_call')
			result =
				'0x' + (typeof this.head === 'function' ? 0 : this.head).toString(16).padStart(64, '0');
		else if (one.method === 'eth_getBalance') result = '0x1';
		else result = null;
		return [{ id: one.id, result }];
	}
}

// --- A. the block tag of a read that names none ------------------------------
{
	const node = new MockNode('A');
	await node.call({ to: ADDR, data: '0x18160ddd' });
	await node.getBalance(ADDR);
	await node.call({ to: ADDR, data: '0x18160ddd', blockTag: 99 });
	await node.call({ to: ADDR, data: '0x18160ddd', blockTag: '0x' + 'ab'.repeat(32) });
	for (const line of node.log) console.log('A sent:', line);
}

// --- B. which identical requests share one answer for cacheTimeout (250 ms) ---
{
	const node = new MockNode('B');
	const count = (m) => node.log.filter((l) => l.startsWith(m)).length;
	await Promise.all([node.call({ to: ADDR, data: '0x01' }), node.call({ to: ADDR, data: '0x01' })]);
	console.log('B two identical call() in one tick -> eth_call requests:', count('eth_call'));
	await Promise.all([
		node.getBalance(ADDR),
		node.getBalance(ADDR),
		node.getBlockNumber(),
		node.getBlockNumber()
	]);
	console.log(
		'B two identical getBalance() and two getBlockNumber() in one tick -> requests:',
		count('eth_getBalance'),
		'and',
		count('eth_blockNumber')
	);
	await sleep(100);
	node.head = 101; // a new block lands inside the window
	console.log(
		'B 100 ms later the node is at 101; getBlockNumber():',
		await node.getBlockNumber(),
		'-> eth_blockNumber requests:',
		count('eth_blockNumber')
	);
	await sleep(300);
	console.log(
		'B 300 ms after that; getBlockNumber():',
		await node.getBlockNumber(),
		'-> eth_blockNumber requests:',
		count('eth_blockNumber')
	);
}

// --- C. provider.on('block') by polling, against a node whose head goes back --
{
	const heads = [100, 101, 100, 102, 102, 103];
	let i = 0;
	const node = new MockNode('C', { pollingInterval: 20, cacheTimeout: -1 });
	node.head = () => heads[Math.min(i++, heads.length - 1)];
	const seen = [];
	node.on('block', (n) => seen.push(n));
	await sleep(250);
	node.removeAllListeners();
	console.log('C heads the node reported, poll by poll:', JSON.stringify(heads));
	console.log("C 'block' events emitted:             ", JSON.stringify(seen));
	console.log(
		'C eth_blockNumber requests in 250 ms at pollingInterval 20:',
		node.log.filter((l) => l.startsWith('eth_blockNumber')).length
	);
}

// --- D. FallbackProvider, one backend behind --------------------------------
{
	const fresh = new MockNode('fresh');
	const behind = new MockNode('behind');
	fresh.head = 100;
	behind.head = 90;
	// the backend that is behind has the better priority, so it is asked first
	const fallback = new FallbackProvider(
		[
			{ provider: behind, priority: 1, weight: 1 },
			{ provider: fresh, priority: 2, weight: 1 }
		],
		Network.from(1),
		{ quorum: 1, cacheTimeout: -1 }
	);
	console.log('D quorum 1; backends: behind@90 (priority 1), fresh@100 (priority 2)');
	console.log('D fallback.getBlockNumber():', await fallback.getBlockNumber());
	const answer = await fallback.call({ to: ADDR, data: '0x01' });
	console.log('D fallback.call(): answered from the state at head', Number(answer));
	console.log(
		'D   eth_call sent to behind:',
		behind.log.filter((l) => l.startsWith('eth_call')).length,
		'| to fresh:',
		fresh.log.filter((l) => l.startsWith('eth_call')).length
	);
	console.log(
		'D   the call the backend received:',
		behind.log.find((l) => l.startsWith('eth_call'))
	);
	await sleep(300); // past the 250 ms sharing of getBlockNumber
	behind.head = 80;
	console.log('D behind drops to 80; fallback.getBlockNumber():', await fallback.getBlockNumber());
	await sleep(300);
	behind.head = 120;
	console.log('D behind jumps to 120; fallback.getBlockNumber():', await fallback.getBlockNumber());
	await sleep(300);
	behind.head = 110;
	console.log('D behind back at 110; fallback.getBlockNumber():', await fallback.getBlockNumber());

	const both = new FallbackProvider(
		[
			{ provider: behind, priority: 1, weight: 1 },
			{ provider: fresh, priority: 1, weight: 1 }
		],
		Network.from(1),
		{ quorum: 2, cacheTimeout: -1 }
	);
	behind.head = 90;
	try {
		const a = await Promise.race([
			both.call({ to: ADDR, data: '0x01' }),
			sleep(1500).then(() => 'no answer in 1.5 s')
		]);
		console.log(
			'D quorum 2, backends at 90 and 100, call():',
			typeof a === 'string' && a.startsWith('0x') ? `answered from head ${Number(a)}` : a
		);
	} catch (e) {
		console.log(
			'D quorum 2, backends at 90 and 100, call(): threw',
			e.code,
			'-',
			String(e.shortMessage ?? e.message).slice(0, 100)
		);
	}
}
process.exit(0);

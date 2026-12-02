// @gud/drift 1.0.2: what a cached read is keyed by and when the cache lets go.
// A hand-written adapter stands in for the chain; no network.
import { createDrift } from '@gud/drift';

console.log('PROBE drift');

const abi = [
	{
		type: 'function',
		name: 'totalSupply',
		inputs: [],
		outputs: [{ type: 'uint256' }],
		stateMutability: 'view'
	}
];
const address = '0x00000000000000000000000000000000000000aa';

function makeChain(chainId) {
	const chain = { chainId, head: 100n, log: [] };
	chain.adapter = new Proxy(
		{
			async getChainId() {
				chain.log.push('getChainId');
				return chain.chainId;
			},
			async getBlockNumber() {
				chain.log.push('getBlockNumber');
				return chain.head;
			},
			// the "state" a read returns is the node's head, so a stale answer is visible
			async read(params) {
				chain.log.push(`read block=${String(params.block)}`);
				return chain.head;
			},
			async multicall(params) {
				chain.log.push(`multicall(${params.calls.length}) block=${String(params.block)}`);
				return params.calls.map(() =>
					params.allowFailure === false ? chain.head : { success: true, value: chain.head }
				);
			}
		},
		{
			get(target, prop) {
				if (prop in target) return target[prop];
				if (prop === 'then') return undefined;
				return (...args) => {
					chain.log.push(`(unmocked) ${String(prop)}`);
					return undefined;
				};
			}
		}
	);
	return chain;
}

const chain = makeChain(1);
const drift = createDrift({ adapter: chain.adapter, batch: false });
const reads = () =>
	chain.log.filter((l) => l.startsWith('read') || l.startsWith('multicall')).length;

console.log(
	'A read, no block named ->',
	await drift.read({ abi, address, fn: 'totalSupply' }),
	'| requests so far:',
	reads()
);
console.log(
	'A the key it is kept under:',
	await drift.cache.readKey({ abi, address, fn: 'totalSupply' })
);

chain.head = 105n;
console.log(
	'B five blocks later, same read ->',
	await drift.read({ abi, address, fn: 'totalSupply' }),
	'| requests so far:',
	reads()
);

console.log(
	'C same read at block 105n ->',
	await drift.read({ abi, address, fn: 'totalSupply', block: 105n }),
	'| requests so far:',
	reads()
);
console.log(
	'C the key it is kept under:',
	await drift.cache.readKey({ abi, address, fn: 'totalSupply', block: 105n })
);
console.log(
	'C same read at block "latest" ->',
	await drift.read({ abi, address, fn: 'totalSupply', block: 'latest' }),
	'| requests so far:',
	reads()
);
chain.head = 106n;
console.log(
	'C one block later, "latest" again ->',
	await drift.read({ abi, address, fn: 'totalSupply', block: 'latest' }),
	'| requests so far:',
	reads()
);

console.log(
	'D multicall of the same read, no block ->',
	JSON.stringify(await drift.multicall({ calls: [{ abi, address, fn: 'totalSupply' }] }), (_, v) =>
		typeof v === 'bigint' ? `${v}n` : v
	),
	'| requests so far:',
	reads()
);

await drift.cache.invalidateRead({ abi, address, fn: 'totalSupply' });
console.log(
	'E after cache.invalidateRead(): read ->',
	await drift.read({ abi, address, fn: 'totalSupply' }),
	'| requests so far:',
	reads()
);

// the chain id is asked once and kept: the adapter moving to another chain is not seen
chain.chainId = 5;
chain.head = 7n;
console.log(
	'F the adapter now answers chain 5 at head 7; read ->',
	await drift.read({ abi, address, fn: 'totalSupply' }),
	'| key:',
	await drift.cache.readKey({ abi, address, fn: 'totalSupply' })
);
console.log(
	'F getChainId requests in the whole run:',
	chain.log.filter((l) => l === 'getChainId').length
);
console.log(
	'F requests, in order:',
	JSON.stringify(chain.log.filter((l) => !l.startsWith('(unmocked)')))
);
const unmocked = [...new Set(chain.log.filter((l) => l.startsWith('(unmocked)')))];
if (unmocked.length)
	console.log('  adapter methods the probe did not mock but drift called:', unmocked.join(', '));

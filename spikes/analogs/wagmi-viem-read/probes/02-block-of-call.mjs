// Q2 (C2): which block a call that names none is sent at, and whether the
// chunks of one multicall are of one block.
import { createConfig, getBalance, readContract, readContracts } from '@wagmi/core';
import { createPublicClient } from 'viem';
import { mainnet } from 'viem/chains';
import { abi, alice, bob, makeNode, say, show, sleep, token } from './lib.mjs';

say('PROBE 02-block-of-call');

const call = { abi, address: token, functionName: 'balanceOf', args: [alice] };

// --- 1. viem, a client with no batch ---------------------------------------
{
	const node = makeNode({ name: 'node' });
	const client = createPublicClient({ chain: mainnet, transport: node.transport() });
	const result = await client.readContract(call);
	await client.getBalance({ address: alice });
	await client.multicall({ contracts: [call, { ...call, args: [bob] }] });
	for (const line of node.lines()) say('1 plain client:', line);
	say(
		'1 readContract returned',
		show(result),
		'(typeof',
		typeof result + ': the answer only, no block beside it)'
	);
}

// --- 2. viem, batch.multicall on (what wagmi's createConfig sets by default) -
{
	const node = makeNode({ name: 'node' });
	const client = createPublicClient({
		batch: { multicall: true },
		chain: mainnet,
		transport: node.transport()
	});
	await Promise.all([client.readContract(call), client.getBalance({ address: alice })]);
	for (const line of node.lines()) say('2 batch.multicall client:', line);
}

// --- 3. the client-level default: experimental_blockTag ----------------------
{
	const node = makeNode({ name: 'node' });
	const client = createPublicClient({
		chain: mainnet,
		experimental_blockTag: 'safe',
		transport: node.transport()
	});
	await client.readContract(call);
	await client.getBalance({ address: alice });
	for (const line of node.lines()) say("3 experimental_blockTag: 'safe':", line);
}
{
	const node = makeNode({ name: 'node' });
	const fastChain = { ...mainnet, experimental_preconfirmationTime: 200 };
	const client = createPublicClient({ chain: fastChain, transport: node.transport() });
	await client.readContract(call);
	for (const line of node.lines()) say('3 a chain with experimental_preconfirmationTime:', line);
}

// --- 4. an explicit blockNumber goes through ---------------------------------
{
	const node = makeNode({ name: 'node' });
	const client = createPublicClient({
		batch: { multicall: true },
		chain: mainnet,
		transport: node.transport()
	});
	await client.readContract({ ...call, blockNumber: 19_000_000n });
	await client.multicall({ contracts: [call], blockNumber: 19_000_000n });
	for (const line of node.lines()) say('4 blockNumber 19000000n:', line);
}

// --- 5. chunks of one multicall, on a node whose head moves -----------------
for (const batching of [false, true]) {
	const node = makeNode({ name: 'node', head: 500n });
	node.headMovesPerCall = true;
	node.answerWithHead = true; // each inner call answers with the block it was answered at
	const client = createPublicClient({
		...(batching ? { batch: { multicall: true } } : {}),
		chain: mainnet,
		transport: node.transport()
	});
	// balanceOf(address) is 36 bytes of calldata: batchSize 80 holds two per chunk
	const contracts = [alice, bob, alice, bob, alice].map((who) => ({ ...call, args: [who] }));
	const results = await client.multicall({ allowFailure: false, batchSize: 80, contracts });
	say(
		`5 multicall of 5 calls, batchSize 80, client batch ${batching ? 'on' : 'off'}:`,
		node.count('eth_call'),
		'eth_call, every one at',
		[...new Set(node.log.map((r) => r.params[1]))].join(','),
		'| the answers say they were read at blocks',
		show(results)
	);
}

// --- 6. wagmi core: the same, and what readContracts returns -----------------
{
	const node = makeNode({ name: 'node' });
	const config = createConfig({
		chains: [mainnet],
		storage: null,
		transports: { [mainnet.id]: node.transport() }
	});
	const one = await readContract(config, call);
	const many = await readContracts(config, { contracts: [call, { ...call, args: [bob] }] });
	const balance = await getBalance(config, { address: alice });
	await sleep(5);
	for (const line of node.lines()) say('6 wagmi core:', line);
	say('6 readContract ->', show(one));
	say('6 readContracts ->', show(many));
	say('6 getBalance ->', show(balance));
}

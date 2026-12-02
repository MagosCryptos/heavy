// Question 1 (W1): viem's waitForTransactionReceipt against a scripted node.
// How it polls, how a replacement is found and named, what happens when the
// node dropped the original before the first read, what `confirmations` does,
// and what wagmi's action adds.
import { createConfig, waitForTransactionReceipt as wagmiWait } from '@wagmi/core';
import { createPublicClient } from 'viem';
import { base, mainnet } from 'viem/chains';

import {
	ADDR,
	RpcError,
	describeError,
	fakeNode,
	follow,
	hash,
	header,
	hex,
	installClock,
	nodeTransport,
	printLog,
	rpcBlock,
	rpcReceipt,
	rpcTx,
	runUntilSettled,
	say,
	section
} from '../lib/harness.mjs';

const clock = installClock();
header('01-receipt-wait', 'viem', '@wagmi/core');

const BLOCK_TIME = 12_000;
const START_HEAD = 100;

/**
 * A chain whose head is START_HEAD at the start of a scenario and grows by one
 * every 12 s of virtual time. A transaction `minedIn` a block is in that block
 * and has a receipt once the head reaches it. A `dropped` one is unknown to
 * the node by hash.
 */
function scriptedChain(
	txs,
	{
		senderAndNonce = true,
		revertData,
		blockScanLatency = 0,
		blockTime = BLOCK_TIME,
		blocksLagBy = 0
	} = {}
) {
	const t0 = Date.now();
	const head = () => START_HEAD + Math.floor((Date.now() - t0) / blockTime);
	const mined = (tx) => tx.minedIn !== undefined && head() >= tx.minedIn;
	const handlers = {
		eth_chainId: () => '0x1',
		eth_blockNumber: () => hex(head()),
		eth_getTransactionByHash: ([h]) => {
			const tx = txs.find((tx) => tx.hash === h);
			if (!tx || tx.dropped) return null;
			return rpcTx({ ...tx, blockNumber: mined(tx) ? tx.minedIn : null });
		},
		eth_getTransactionReceipt: ([h]) => {
			const tx = txs.find((tx) => tx.hash === h);
			if (!tx || !mined(tx)) return null;
			return rpcReceipt({ hash: h, blockNumber: tx.minedIn, status: tx.status ?? 1, to: tx.to });
		},
		eth_getBlockByNumber: async ([n]) => {
			const number = Number(BigInt(n));
			if (blockScanLatency) await new Promise((resolve) => setTimeout(resolve, blockScanLatency));
			// `blocksLagBy`: the node that serves blocks is behind the one that serves the head.
			if (number > head() - blocksLagBy) return null;
			return rpcBlock(
				number,
				txs.filter((tx) => tx.minedIn === number).map((tx) => rpcTx({ ...tx, blockNumber: number }))
			);
		},
		eth_call: () => {
			if (revertData) throw new RpcError(3, 'execution reverted: Too low', revertData);
			return '0x';
		}
	};
	if (senderAndNonce)
		handlers.eth_getTransactionBySenderAndNonce = ([sender, nonce]) => {
			const slot = txs.filter(
				(tx) => (tx.from ?? ADDR.alice) === sender && hex(tx.nonce ?? 7) === nonce && !tx.dropped
			);
			const tx = slot.find(mined) ?? slot[0];
			return tx ? rpcTx({ ...tx, blockNumber: mined(tx) ? tx.minedIn : null }) : null;
		};
	return fakeNode(handlers);
}

const ORIGINAL = hash(0xaa);
const REPLACEMENT = hash(0xbb);

async function scenario(
	title,
	txs,
	{
		chainOptions,
		parameters = {},
		limit = 200_000,
		log = 0,
		through = 'viem',
		chain = mainnet,
		step = 500
	} = {}
) {
	section(title);
	const node = scriptedChain(txs, chainOptions);
	const t0 = Date.now();
	const replaced = [];
	const onReplaced = (response) =>
		replaced.push(
			`onReplaced at t=${Date.now() - t0}: reason=${response.reason} replacedTransaction.hash=${response.replacedTransaction.hash.slice(0, 6)} transaction.hash=${response.transaction.hash.slice(0, 6)} transactionReceipt.status=${response.transactionReceipt.status} keys=[${Object.keys(response).join(',')}]`
		);
	let promise;
	if (through === 'viem') {
		const client = createPublicClient({ chain, transport: nodeTransport(node) });
		if (log)
			say(`client.pollingInterval=${client.pollingInterval} client.cacheTime=${client.cacheTime}`);
		promise = client.waitForTransactionReceipt({ hash: ORIGINAL, onReplaced, ...parameters });
	} else {
		const config = createConfig({
			chains: [mainnet],
			transports: { [mainnet.id]: nodeTransport(node) }
		});
		promise = wagmiWait(config, { hash: ORIGINAL, onReplaced, ...parameters });
	}
	const state = await runUntilSettled(clock, follow(promise), limit, step);
	for (const entry of node.log) entry.t -= t0;
	if (log) printLog(node, { limit: log });
	for (const entry of node.log.filter((entry) => entry.method === 'eth_call').slice(0, 1))
		say(
			`eth_call was made with block parameter ${JSON.stringify(entry.params[1])} (the transaction was mined in 101)`
		);
	for (const line of replaced) say(line);
	if (state.status === 'resolved')
		say(
			`RESOLVED at t=${state.at - t0}: receipt.transactionHash=${state.value.transactionHash.slice(0, 6)} status=${state.value.status} blockNumber=${state.value.blockNumber}`
		);
	else if (state.status === 'rejected')
		say(`REJECTED at t=${state.at - t0}: ${describeError(state.error)}`);
	else say(`STILL PENDING after ${Date.now() - t0} ms of virtual time`);
	say(`requests: ${JSON.stringify(node.counts())}`);
	return { node, state };
}

// A. The plain case, with every request shown.
await scenario(
	'A. plain: pending at the start, mined in block 102 (t=24 s); defaults; every request',
	[{ hash: ORIGINAL, minedIn: 102 }],
	{ log: 30 }
);

// B. Replacements seen pending first.
await scenario(
	'B1. seen pending, then a transaction with the same sender and nonce, same to/value/input, is mined in 102',
	[{ hash: ORIGINAL }, { hash: REPLACEMENT, minedIn: 102, fee: 50 }]
);
await scenario(
	'B2. same, but the replacement is a 0-value transfer to oneself (a wallet "cancel")',
	[{ hash: ORIGINAL }, { hash: REPLACEMENT, minedIn: 102, to: ADDR.alice, value: 0, input: '0x' }]
);
await scenario('B3. same, but the replacement has other calldata', [
	{ hash: ORIGINAL },
	{ hash: REPLACEMENT, minedIn: 102, input: '0xdeadbeef' }
]);
await scenario(
	'B4. as B1 with checkReplacement: false',
	[{ hash: ORIGINAL }, { hash: REPLACEMENT, minedIn: 102, fee: 50 }],
	{
		parameters: { checkReplacement: false }
	}
);

// C. Dropped before the first read; the app passes only the hash (the default).
await scenario(
	'C1. the node dropped the original before the first read; replacement mined LATER (block 101); only `hash` passed',
	[
		{ hash: ORIGINAL, dropped: true },
		{ hash: REPLACEMENT, minedIn: 101, fee: 50 }
	],
	{ log: 12 }
);

// D/E. Dropped before the first read; the app passes `replacement: { from, nonce, … }`.
const replacement = { from: ADDR.alice, nonce: 7, to: ADDR.token, value: 0n, input: '0xa9059cbb' };
await scenario(
	'D1. dropped; `replacement` passed; node HAS eth_getTransactionBySenderAndNonce; replacement mined EARLIER (block 98)',
	[
		{ hash: ORIGINAL, dropped: true },
		{ hash: REPLACEMENT, minedIn: 98, fee: 50 }
	],
	{ parameters: { replacement }, log: 12 }
);
await scenario(
	'E1. dropped; `replacement` passed; node LACKS the method; replacement mined EARLIER (block 98)',
	[
		{ hash: ORIGINAL, dropped: true },
		{ hash: REPLACEMENT, minedIn: 98, fee: 50 }
	],
	{ parameters: { replacement }, chainOptions: { senderAndNonce: false }, log: 12 }
);
await scenario(
	'E2. dropped; `replacement` passed; node LACKS the method; replacement mined LATER (block 101)',
	[
		{ hash: ORIGINAL, dropped: true },
		{ hash: REPLACEMENT, minedIn: 101, fee: 50 }
	],
	{ parameters: { replacement }, chainOptions: { senderAndNonce: false } }
);
await scenario(
	'E3. dropped and never replaced (the wallet gave it up); `replacement` passed; node has the method',
	[{ hash: ORIGINAL, dropped: true }],
	{ parameters: { replacement } }
);

// F. confirmations.
await scenario('F. confirmations: 3, mined in block 101', [{ hash: ORIGINAL, minedIn: 101 }], {
	parameters: { confirmations: 3 },
	log: 30
});

// G. A reverted transaction.
await scenario('G1. reverted, viem', [{ hash: ORIGINAL, minedIn: 101, status: 0 }]);
await scenario(
	'G2. reverted, wagmi action (node answers the replayed eth_call with a revert)',
	[{ hash: ORIGINAL, minedIn: 101, status: 0 }],
	{
		through: 'wagmi',
		chainOptions: {
			// Error(string) "Too low"
			revertData:
				'0x08c379a0000000000000000000000000000000000000000000000000000000000000002000000000000000000000000000000000000000000000000000000000000000' +
				'07546f6f206c6f7700000000000000000000000000000000000000000000000000'
		}
	}
);

await scenario(
	'G3. reverted, wagmi action (the replayed eth_call does not revert: the state moved on)',
	[{ hash: ORIGINAL, minedIn: 101, status: 0 }],
	{
		through: 'wagmi'
	}
);

// H. wagmi's default timeout.
await scenario(
	"H. as C1 through wagmi's action (its default timeout is 0), one hour of virtual time",
	[
		{ hash: ORIGINAL, dropped: true },
		{ hash: REPLACEMENT, minedIn: 101, fee: 50 }
	],
	{ through: 'wagmi', limit: 3_600_000 }
);

// I. Blocks that arrive while a block scan is in flight (a chain with 200 ms
// blocks, which viem polls every 500 ms, and a node that takes 600 ms to
// return a block with its transactions).
await scenario(
	'I. Base (200 ms blocks, polled every 500 ms); seen pending; eth_getBlockByNumber takes 600 ms; replacement mined in block 103',
	[{ hash: ORIGINAL }, { hash: REPLACEMENT, minedIn: 103, fee: 50 }],
	{
		chain: base,
		chainOptions: { blockScanLatency: 600, blockTime: 200 },
		log: 14,
		limit: 20_000,
		step: 50
	}
);

// J. The node that answers eth_getBlockByNumber is behind the one that
// answers eth_blockNumber (two nodes behind one URL), for longer than the
// retries last. The transaction itself is fine: pending, mined in block 103.
await scenario(
	'J. seen pending; the announced head cannot be fetched (the block-serving node is 2 blocks behind); mined in 103',
	[{ hash: ORIGINAL, minedIn: 103 }],
	{ chainOptions: { blocksLagBy: 2 }, log: 14 }
);

clock.uninstall();

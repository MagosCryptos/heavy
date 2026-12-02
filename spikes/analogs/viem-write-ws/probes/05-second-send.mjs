// Question 5 (W1): does anything in viem stop a second send of the same
// transaction when the app sends again after a failed wait? What nonceManager
// guarantees.
import { createWalletClient, keccak256, parseTransaction } from 'viem';
import { nonceManager, privateKeyToAccount } from 'viem/accounts';
import { mainnet } from 'viem/chains';

import {
	ADDR,
	RpcError,
	describeError,
	fakeNode,
	hash,
	header,
	hex,
	nodeTransport,
	say,
	section
} from '../lib/harness.mjs';

header('05-second-send', 'viem');

const KEY = `0x${'1'.repeat(64)}`;
const send = { to: ADDR.bob, value: 1n };

/** A node whose pending nonce for the account is `pendingNonce()`. */
function node({ pendingNonce, refuse = () => false }) {
	const raw = [];
	const n = fakeNode({
		eth_chainId: () => '0x1',
		eth_getTransactionCount: () => hex(pendingNonce(raw)),
		eth_estimateGas: () => hex(21_000),
		eth_getBlockByNumber: () => ({
			number: '0x64',
			baseFeePerGas: '0x7',
			timestamp: '0x1',
			transactions: []
		}),
		eth_maxPriorityFeePerGas: () => '0x1',
		eth_sendRawTransaction: ([serialized]) => {
			if (refuse(raw)) throw new RpcError(-32000, 'insufficient funds for gas * price + value');
			raw.push(serialized);
			return keccak256(serialized);
		}
	});
	n.raw = raw;
	return n;
}
const nonces = (n) => n.raw.map((serialized) => parseTransaction(serialized).nonce);
const distinct = (n) => new Set(n.raw.map((serialized) => keccak256(serialized))).size;

section("A. a wallet's account (json-rpc): sendTransaction twice with the same arguments");
{
	let sent = 0;
	const wallet = fakeNode({ eth_chainId: () => '0x1', eth_sendTransaction: () => hash(++sent) });
	const client = createWalletClient({
		account: ADDR.alice,
		chain: mainnet,
		transport: nodeTransport(wallet)
	});
	const first = await client.sendTransaction(send);
	const second = await client.sendTransaction(send);
	const params = wallet.log
		.filter((entry) => entry.method === 'eth_sendTransaction')
		.map((entry) => entry.params[0]);
	say(
		`the wallet was asked to send ${params.length} times; nonce in the requests: ${params.map((p) => String(p.nonce)).join(', ')}; keys: ${Object.keys(JSON.parse(JSON.stringify(params[0]))).join(',')}`
	);
	say(
		`hashes returned: ${first.slice(0, 6)}, ${second.slice(0, 6)} (two transactions; nothing was read from a node first)`
	);
}

section(
	'B. a local account, no nonceManager: the pending nonce is read from the node for each send'
);
{
	const n = node({ pendingNonce: (raw) => 7 + raw.length });
	const client = createWalletClient({
		account: privateKeyToAccount(KEY),
		chain: mainnet,
		transport: nodeTransport(n)
	});
	await client.sendTransaction(send);
	await client.sendTransaction(send);
	say(
		`node counts the first as pending: nonces sent=${nonces(n).join(', ')}; distinct transactions=${distinct(n)}`
	);
}
{
	// A load-balanced node whose pending count does not see the first one yet.
	const n = node({ pendingNonce: () => 7 });
	const client = createWalletClient({
		account: privateKeyToAccount(KEY),
		chain: mainnet,
		transport: nodeTransport(n)
	});
	await client.sendTransaction(send);
	await client.sendTransaction(send);
	say(
		`node's pending count has not seen the first: nonces sent=${nonces(n).join(', ')}; distinct transactions=${distinct(n)} (byte for byte the same when the fees are the same)`
	);
}

section("C. a local account with viem's nonceManager");
{
	const n = node({ pendingNonce: () => 7 });
	const client = createWalletClient({
		account: privateKeyToAccount(KEY, { nonceManager }),
		chain: mainnet,
		transport: nodeTransport(n)
	});
	await client.sendTransaction(send);
	await client.sendTransaction(send);
	say(
		`node's pending count stays at 7: nonces sent=${nonces(n).join(', ')}; distinct transactions=${distinct(n)}`
	);
	await Promise.all([
		client.sendTransaction(send),
		client.sendTransaction(send),
		client.sendTransaction(send)
	]);
	say(
		`three more at once: nonces sent=${nonces(n).join(', ')}; eth_getTransactionCount requests in all=${n.count('eth_getTransactionCount')}`
	);
}
{
	let refuse = true;
	const n = node({ pendingNonce: () => 7, refuse: () => refuse });
	const client = createWalletClient({
		account: privateKeyToAccount(KEY, { nonceManager }),
		chain: mainnet,
		transport: nodeTransport(n)
	});
	try {
		await client.sendTransaction(send);
	} catch (error) {
		say(`a send the node refuses: ${describeError(error)}`);
	}
	refuse = false;
	await client.sendTransaction(send);
	say(`the next send: nonce=${nonces(n).join(', ')} (the refused one's nonce was given back)`);
}

section('D. what the app can do by hand: the same nonce again');
{
	const n = node({ pendingNonce: () => 7 });
	const client = createWalletClient({
		account: privateKeyToAccount(KEY, { nonceManager }),
		chain: mainnet,
		transport: nodeTransport(n)
	});
	await client.sendTransaction({ ...send, nonce: 7 });
	await client.sendTransaction({ ...send, nonce: 7 });
	say(
		`explicit nonce: 7 twice: nonces sent=${nonces(n).join(', ')}; distinct transactions=${distinct(n)}; eth_getTransactionCount requests=${n.count('eth_getTransactionCount')}`
	);
}

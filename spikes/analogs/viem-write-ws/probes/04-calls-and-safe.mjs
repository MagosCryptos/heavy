// Questions 4 and 8 (W3, W4): requests that are not hashes.
// EIP-5792 in viem (sendCalls, getCallsStatus, waitForCallsStatus,
// showCallsStatus), its fallback for a wallet without wallet_sendCalls, and a
// Safe: the real SafeAppProvider (0.18.6) over a scripted Safe Apps SDK.
import { SafeAppProvider } from '@safe-global/safe-apps-provider';
import { createPublicClient, createWalletClient } from 'viem';
import { mainnet } from 'viem/chains';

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
	rpcBlock,
	rpcReceipt,
	rpcTx,
	runUntilSettled,
	say,
	section
} from '../lib/harness.mjs';

const clock = installClock();
header(
	'04-calls-and-safe',
	'viem',
	'@safe-global/safe-apps-provider',
	'@safe-global/safe-apps-sdk'
);

const ALICE = '0x00000000000000000000000000000000000A11cE';
const calls = [
	{ to: ADDR.token, data: '0x095ea7b3' }, // approve
	{ to: ADDR.bob, data: '0xb6b55f25' } // deposit
];
const requests = (node, from = 0) =>
	node.log
		.slice(from)
		.map((entry) => `t=${entry.t - node.t0} ${entry.method}`)
		.join('  ') || 'none';
const outcome = (state, t0) =>
	state.status === 'resolved'
		? `resolved at t=${state.at - t0}`
		: state.status === 'rejected'
			? `rejected at t=${state.at - t0}: ${describeError(state.error)}`
			: 'still pending';
const statusLine = (result) =>
	`status=${result.status} statusCode=${result.statusCode} atomic=${result.atomic} receipts=${result.receipts?.length} version=${result.version}`;

// ---------------------------------------------------------------------------
section('A. a wallet with EIP-5792: what sendCalls sends and returns');
{
	const wallet = fakeNode({ wallet_sendCalls: () => ({ id: '0xb1d' }) });
	const client = createWalletClient({
		account: ALICE,
		chain: mainnet,
		transport: nodeTransport(wallet)
	});
	const result = await client.sendCalls({ calls });
	say(`wallet_sendCalls params: ${JSON.stringify(wallet.log[0].params[0])}`);
	say(`returned: ${JSON.stringify(result)}`);
	say(`requests the wallet got: ${wallet.log.map((entry) => entry.method).join(', ')}`);
}

section(
	'B. waitForCallsStatus for each terminal status a wallet may answer (pending until t=24 s)'
);
for (const code of [200, 400, 500, 600]) {
	const t0 = Date.now();
	const wallet = fakeNode({
		wallet_getCallsStatus: () =>
			Date.now() - t0 < 24_000
				? { version: '2.0.0', id: '0xb1d', chainId: '0x1', status: 100, atomic: false }
				: {
						version: '2.0.0',
						id: '0xb1d',
						chainId: '0x1',
						status: code,
						atomic: false,
						receipts:
							code === 600
								? [
										rpcReceipt({ hash: hash(1), blockNumber: 101 }),
										rpcReceipt({ hash: hash(2), blockNumber: 101, status: 0 })
									]
								: [rpcReceipt({ hash: hash(1), blockNumber: 101, status: code === 200 ? 1 : 0 })]
					}
	});
	const client = createWalletClient({
		account: ALICE,
		chain: mainnet,
		transport: nodeTransport(wallet)
	});
	const state = await runUntilSettled(
		clock,
		follow(client.waitForCallsStatus({ id: '0xb1d' })),
		100_000,
		500
	);
	say(
		`wallet answers ${code}: ${outcome(state, t0)}${state.value ? `; ${statusLine(state.value)}; receipt statuses=[${state.value.receipts.map((receipt) => receipt.status).join(',')}]` : ''}; polls=${wallet.count('wallet_getCallsStatus')}`
	);
}
{
	const t0 = Date.now();
	const wallet = fakeNode({
		wallet_getCallsStatus: () => ({
			version: '2.0.0',
			id: '0xb1d',
			chainId: '0x1',
			status: 100,
			atomic: false
		})
	});
	const client = createWalletClient({
		account: ALICE,
		chain: mainnet,
		transport: nodeTransport(wallet)
	});
	const state = await runUntilSettled(
		clock,
		follow(client.waitForCallsStatus({ id: '0xb1d' })),
		100_000,
		500
	);
	say(
		`wallet answers 100 for good, defaults: ${outcome(state, t0)}; polls=${wallet.count('wallet_getCallsStatus')}`
	);
}
{
	const t0 = Date.now();
	const wallet = fakeNode({
		wallet_getCallsStatus: () => ({
			version: '2.0.0',
			id: '0xb1d',
			chainId: '0x1',
			status: 600,
			atomic: false,
			receipts: []
		})
	});
	const client = createWalletClient({
		account: ALICE,
		chain: mainnet,
		transport: nodeTransport(wallet)
	});
	const state = await runUntilSettled(
		clock,
		follow(client.waitForCallsStatus({ id: '0xb1d', throwOnFailure: true })),
		100_000,
		100
	);
	say(
		`wallet answers 600, throwOnFailure: true: ${outcome(state, t0)}; polls=${wallet.count('wallet_getCallsStatus')}`
	);
}

// ---------------------------------------------------------------------------
/** A wallet with no wallet_sendCalls. Its transactions are mined as scripted. */
function plainWallet({ reject = [], mined = {} } = {}) {
	const t0 = Date.now();
	let sent = 0;
	const wallet = fakeNode({
		eth_chainId: () => '0x1',
		eth_sendTransaction: () => {
			const index = ++sent;
			if (reject.includes(index)) throw new RpcError(4001, 'User rejected the request.');
			return hash(index);
		},
		eth_getTransactionReceipt: ([h]) => {
			const index = Number(BigInt(h) & 0xffn);
			const script = mined[index];
			if (!script || Date.now() - t0 < script.at) return null;
			return rpcReceipt({ hash: h, blockNumber: 101, status: script.status });
		}
	});
	wallet.t0 = t0;
	return wallet;
}
const parts = (id) => {
	const body = id.slice(2);
	const words = body.match(/.{64}/g);
	return `${words.length} words of 32 bytes: ${words.map((word) => (/^0+$/.test(word) ? 'ZERO' : /^(5792)+$/.test(word) ? 'MAGIC(5792…)' : /^0+1$/.test(word) ? 'chainId=1' : `hash ${word.slice(0, 4)}…`)).join(' | ')}`;
};

section('C. a wallet WITHOUT wallet_sendCalls');
{
	const wallet = plainWallet();
	const client = createWalletClient({
		account: ALICE,
		chain: mainnet,
		transport: nodeTransport(wallet)
	});
	const state = await runUntilSettled(clock, follow(client.sendCalls({ calls })), 5_000, 1);
	say(`sendCalls with no experimental_fallback: ${outcome(state, wallet.t0)}`);
}
{
	const wallet = plainWallet({
		mined: { 1: { at: 12_000, status: 1 }, 2: { at: 12_000, status: 0 } }
	});
	const client = createWalletClient({
		account: ALICE,
		chain: mainnet,
		transport: nodeTransport(wallet)
	});
	const state = await runUntilSettled(
		clock,
		follow(client.sendCalls({ calls, experimental_fallback: true })),
		5_000,
		1
	);
	say(`sendCalls with experimental_fallback: true: ${outcome(state, wallet.t0)}`);
	say(`  requests the wallet got: ${requests(wallet)}`);
	say(`  the id it made up: ${parts(state.value.id)}`);
	const pending = await client.getCallsStatus({ id: state.value.id });
	say(`  getCallsStatus before any is mined: ${statusLine(pending)}`);
	await clock.tickAsync(12_000);
	const done = await client.getCallsStatus({ id: state.value.id });
	say(
		`  getCallsStatus once #1 succeeded and #2 reverted: ${statusLine(done)}; receipt statuses=[${done.receipts.map((receipt) => receipt.status).join(',')}]`
	);
	say(
		`  asked through: ${[...new Set(wallet.log.slice(-2).map((entry) => entry.method))].join(', ')} (of the wallet's own transport)`
	);
}
{
	const wallet = plainWallet({ reject: [1], mined: { 2: { at: 12_000, status: 1 } } });
	const client = createWalletClient({
		account: ALICE,
		chain: mainnet,
		transport: nodeTransport(wallet)
	});
	const state = await runUntilSettled(
		clock,
		follow(client.sendCalls({ calls, experimental_fallback: true })),
		5_000,
		1
	);
	say(`the user REJECTS call #1 (approve): ${outcome(state, wallet.t0)}`);
	say(`  requests the wallet got: ${requests(wallet)}`);
	say(`  the id: ${parts(state.value.id)}`);
	await clock.tickAsync(12_000);
	const done = await client.getCallsStatus({ id: state.value.id });
	say(
		`  getCallsStatus once #2 is mined: ${statusLine(done)}; receipt statuses=[${done.receipts.map((receipt) => receipt.status).join(',')}]`
	);
}
{
	const wallet = plainWallet({ reject: [1, 2] });
	const client = createWalletClient({
		account: ALICE,
		chain: mainnet,
		transport: nodeTransport(wallet)
	});
	const state = await runUntilSettled(
		clock,
		follow(client.sendCalls({ calls, experimental_fallback: true })),
		5_000,
		1
	);
	say(`the user rejects both: ${outcome(state, wallet.t0)}`);
}
{
	// #1 is sped up in the wallet: its hash never gets a receipt.
	const wallet = plainWallet({ mined: { 2: { at: 12_000, status: 1 } } });
	const client = createWalletClient({
		account: ALICE,
		chain: mainnet,
		transport: nodeTransport(wallet)
	});
	const sent = await runUntilSettled(
		clock,
		follow(client.sendCalls({ calls, experimental_fallback: true })),
		5_000,
		1
	);
	const state = await runUntilSettled(
		clock,
		follow(client.waitForCallsStatus({ id: sent.value.id })),
		100_000,
		500
	);
	say(
		`call #1 is repriced in the wallet (its first hash never gets a receipt), waitForCallsStatus: ${outcome(state, wallet.t0)}`
	);
}
{
	const wallet = plainWallet();
	const client = createWalletClient({
		account: ALICE,
		chain: mainnet,
		transport: nodeTransport(wallet)
	});
	const state = await runUntilSettled(
		clock,
		follow(client.sendCalls({ calls, experimental_fallback: true, forceAtomic: true })),
		5_000,
		1
	);
	say(
		`experimental_fallback with forceAtomic: true: ${outcome(state, wallet.t0)}; eth_sendTransaction requests=${wallet.count('eth_sendTransaction')}`
	);
}
{
	const wallet = plainWallet();
	const client = createWalletClient({
		account: ALICE,
		chain: mainnet,
		transport: nodeTransport(wallet)
	});
	const state = await runUntilSettled(
		clock,
		follow(client.showCallsStatus({ id: '0xb1d' })),
		5_000,
		1
	);
	say(`showCallsStatus on it: ${outcome(state, wallet.t0)}`);
}

// ---------------------------------------------------------------------------
const SAFE = '0x00000000000000000000000000000000005afE00';
const SAFE_TX_HASH = hash(0x5a);
const EXECUTION_HASH = hash(0xee);
const EXECUTED_AT = 60_000; // the owners sign and one executes, a minute later
const EXECUTION_BLOCK = 105;
// keccak256("ExecutionFailure(bytes32,uint256)") is not computed here: the log
// only has to be there, the probe shows that viem hands the receipt back as is.
const INNER_FAILURE_LOG = {
	address: SAFE,
	topics: [hash(0xf0)],
	data: '0x',
	blockNumber: hex(EXECUTION_BLOCK),
	logIndex: '0x0',
	transactionIndex: '0x0',
	transactionHash: EXECUTION_HASH,
	blockHash: hash(0xb1),
	removed: false
};

/** The chain as any node sees it: only the executing transaction exists on it. */
function chainView(t0) {
	const executed = () => Date.now() - t0 >= EXECUTED_AT;
	const head = () => 100 + Math.floor((Date.now() - t0) / 12_000);
	return {
		executed,
		head,
		receipt: (h) =>
			h === EXECUTION_HASH && executed()
				? {
						...rpcReceipt({
							hash: EXECUTION_HASH,
							blockNumber: EXECUTION_BLOCK,
							from: ADDR.bob,
							to: SAFE
						}),
						logs: [INNER_FAILURE_LOG]
					}
				: null,
		transaction: (h) =>
			h === EXECUTION_HASH && executed()
				? rpcTx({ hash: EXECUTION_HASH, from: ADDR.bob, to: SAFE, blockNumber: EXECUTION_BLOCK })
				: null,
		block: (n) =>
			n === 'latest'
				? rpcBlock(head())
				: Number(BigInt(n)) <= head()
					? rpcBlock(Number(BigInt(n)))
					: null
	};
}

/** The real SafeAppProvider over a scripted SDK (the Safe{Wallet} iframe host). */
function safeWorld({ finalStatus = 'SUCCESS' } = {}) {
	const t0 = Date.now();
	const chain = chainView(t0);
	const sdkLog = [];
	const record = (name, args) => sdkLog.push({ t: Date.now() - t0, name, args });
	const sdk = {
		txs: {
			async send(payload) {
				record('txs.send', payload);
				return { safeTxHash: SAFE_TX_HASH };
			},
			async getBySafeTxHash(h) {
				record('txs.getBySafeTxHash', h);
				if (h !== SAFE_TX_HASH) throw new Error('Transaction not found');
				return chain.executed()
					? {
							txStatus: finalStatus,
							txHash: finalStatus === 'CANCELLED' ? undefined : EXECUTION_HASH,
							txData: {
								dataDecoded: { method: 'multiSend', parameters: [{ valueDecoded: [{}, {}] }] }
							}
						}
					: { txStatus: 'AWAITING_CONFIRMATIONS', txData: {} };
			}
		},
		eth: {
			getTransactionReceipt: async ([h]) => (
				record('eth.getTransactionReceipt', h),
				chain.receipt(h)
			),
			getTransactionByHash: async ([h]) => (
				record('eth.getTransactionByHash', h),
				chain.transaction(h)
			),
			getBlockByNumber: async ([n]) => (record('eth.getBlockByNumber', n), chain.block(n))
		}
	};
	const provider = new SafeAppProvider(
		{ safeAddress: SAFE, chainId: 1, threshold: 2, owners: [], isReadOnly: false },
		sdk
	);
	const publicNode = fakeNode({
		eth_chainId: () => '0x1',
		eth_blockNumber: () => hex(chain.head()),
		eth_getTransactionReceipt: ([h]) => chain.receipt(h),
		eth_getTransactionByHash: ([h]) => chain.transaction(h),
		eth_getBlockByNumber: ([n]) => chain.block(n)
	});
	return { t0, provider, sdkLog, publicNode };
}

section('D. a Safe (SafeAppProvider): what eth_sendTransaction returns');
{
	const w = safeWorld();
	const wallet = createWalletClient({
		account: SAFE,
		chain: mainnet,
		transport: nodeTransport(w.provider)
	});
	const returned = await wallet.sendTransaction({ to: ADDR.token, data: '0x095ea7b3' });
	say(
		`walletClient.sendTransaction returned ${returned.slice(0, 10)}…; it is the safeTxHash: ${returned === SAFE_TX_HASH}; a transaction of that hash on the chain: none, ever`
	);
	say(
		`the SDK was asked: ${w.sdkLog.map((entry) => `${entry.name}(${JSON.stringify(entry.args)})`).join('  ')}`
	);
}

section(
	'E. waiting for that "hash" on the app\'s own public client (what wagmi\'s waitForTransactionReceipt uses)'
);
{
	const w = safeWorld();
	const client = createPublicClient({ chain: mainnet, transport: nodeTransport(w.publicNode) });
	const state = await runUntilSettled(
		clock,
		follow(client.waitForTransactionReceipt({ hash: SAFE_TX_HASH })),
		200_000,
		500
	);
	say(
		`the Safe transaction is executed at t=${EXECUTED_AT} in block ${EXECUTION_BLOCK}; the wait: ${outcome(state, w.t0)}`
	);
	say(`requests: ${JSON.stringify(w.publicNode.counts())}`);
}

section('F. waiting for it on a client over the Safe provider (what getConnectorClient gives)');
{
	const w = safeWorld();
	const wallet = createWalletClient({
		account: SAFE,
		chain: mainnet,
		transport: nodeTransport(w.provider)
	});
	const returned = await wallet.sendTransaction({ to: ADDR.token, data: '0x095ea7b3' });
	const client = createPublicClient({ chain: mainnet, transport: nodeTransport(w.provider) });
	const replaced = [];
	const state = await runUntilSettled(
		clock,
		follow(
			client.waitForTransactionReceipt({
				hash: returned,
				onReplaced: (response) => replaced.push(response.reason)
			})
		),
		200_000,
		500
	);
	say(`the wait: ${outcome(state, w.t0)}`);
	if (state.value)
		say(
			`receipt.transactionHash is the safeTxHash: ${state.value.transactionHash === SAFE_TX_HASH}; is the executing transaction's hash: ${state.value.transactionHash === EXECUTION_HASH}; blockNumber=${state.value.blockNumber} from=${state.value.from.slice(0, 8)}… status=${state.value.status} logs=${state.value.logs.length} onReplaced calls=${replaced.length}`
		);
	const names = {};
	for (const entry of w.sdkLog) names[entry.name] = (names[entry.name] ?? 0) + 1;
	say(`the SDK was asked: ${JSON.stringify(names)}`);
}

section('G. the same Safe through EIP-5792');
for (const finalStatus of ['SUCCESS', 'FAILED', 'CANCELLED']) {
	const w = safeWorld({ finalStatus });
	const wallet = createWalletClient({
		account: SAFE,
		chain: mainnet,
		transport: nodeTransport(w.provider)
	});
	const sent = await wallet.sendCalls({ calls });
	if (finalStatus === 'SUCCESS') {
		say(
			`sendCalls returned ${JSON.stringify({ id: `${sent.id.slice(0, 10)}…` })}; the id is the safeTxHash: ${sent.id === SAFE_TX_HASH}`
		);
		say(
			`getCallsStatus while the owners sign: ${statusLine(await wallet.getCallsStatus({ id: sent.id }))}`
		);
		const state = await runUntilSettled(
			clock,
			follow(wallet.waitForCallsStatus({ id: sent.id })),
			100_000,
			500
		);
		say(`waitForCallsStatus with defaults (executed at t=${EXECUTED_AT}): ${outcome(state, w.t0)}`);
		await clock.tickAsync(1_000);
	} else await clock.tickAsync(EXECUTED_AT + 1_000);
	const status = await wallet.getCallsStatus({ id: sent.id });
	say(
		`Safe says ${finalStatus}: getCallsStatus ${statusLine(status)}; receipt statuses=[${status.receipts.map((receipt) => receipt.status).join(',')}] hashes=[${status.receipts.map((receipt) => receipt.transactionHash.slice(0, 6)).join(',')}]`
	);
}
{
	const w = safeWorld();
	const wallet = createWalletClient({
		account: SAFE,
		chain: mainnet,
		transport: nodeTransport(w.provider)
	});
	const state = await runUntilSettled(
		clock,
		follow(wallet.showCallsStatus({ id: SAFE_TX_HASH })),
		5_000,
		1
	);
	say(`showCallsStatus on a Safe: ${outcome(state, w.t0)}`);
	const lower = createWalletClient({
		account: SAFE.toLowerCase(),
		chain: mainnet,
		transport: nodeTransport(w.provider)
	});
	const lowerState = await runUntilSettled(clock, follow(lower.sendCalls({ calls })), 5_000, 1);
	say(`sendCalls with the Safe's address in lower case: ${outcome(lowerState, w.t0)}`);
}

clock.uninstall();

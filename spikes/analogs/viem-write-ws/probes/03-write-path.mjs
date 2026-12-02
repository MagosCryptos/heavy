// Question 3: what writeContract / sendTransaction ask of the node and of the
// wallet in wagmi 3 and viem. Is anything simulated before the wallet is
// asked, how the chain is checked, and whether the account is pinned between
// simulateContract and writeContract(request).
import {
	connect,
	createConfig,
	createConnector,
	simulateContract,
	writeContract
} from '@wagmi/core';
import { createPublicClient, createWalletClient, custom, erc20Abi } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { mainnet, optimism } from 'viem/chains';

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
	section,
	short
} from '../lib/harness.mjs';

header('03-write-path', 'viem', '@wagmi/core');

const ALICE = '0x00000000000000000000000000000000000A11cE';
const BOB = '0x0000000000000000000000000000000000000B0b';
const transfer = {
	abi: erc20Abi,
	address: ADDR.token,
	functionName: 'transfer',
	args: [ADDR.bob, 5n]
};
const TRUE = `0x${'0'.repeat(63)}1`;
// Error(string) "Too low"
const REVERT =
	'0x08c379a00000000000000000000000000000000000000000000000000000000000000020' +
	'0000000000000000000000000000000000000000000000000000000000000007' +
	'546f6f206c6f7700000000000000000000000000000000000000000000000000';

function world({ reverts = false } = {}) {
	const publicNode = (id) =>
		fakeNode(
			{
				eth_chainId: () => hex(id),
				eth_call: () => {
					if (reverts) throw new RpcError(3, 'execution reverted: Too low', REVERT);
					return TRUE;
				},
				eth_estimateGas: () => {
					if (reverts) throw new RpcError(3, 'execution reverted: Too low', REVERT);
					return hex(60_000);
				},
				eth_getTransactionCount: () => hex(7),
				eth_getBlockByNumber: () => ({
					number: '0x64',
					baseFeePerGas: '0x7',
					timestamp: '0x1',
					transactions: []
				}),
				eth_maxPriorityFeePerGas: () => '0x1',
				eth_gasPrice: () => '0x8',
				eth_sendRawTransaction: () => hash(0xcc)
			},
			{ name: `public node of chain ${id}` }
		);
	const nodes = { 1: publicNode(1), 10: publicNode(10) };
	const state = { accounts: [ALICE], chainId: 1 };
	const wallet = fakeNode(
		{
			eth_accounts: () => state.accounts,
			eth_requestAccounts: () => state.accounts,
			eth_chainId: () => hex(state.chainId),
			eth_sendTransaction: () => hash(0xaa)
		},
		{ name: 'wallet' }
	);
	const connector = createConnector((config) => ({
		id: 'fake',
		name: 'Fake wallet',
		type: 'fake',
		async connect() {
			return { accounts: state.accounts, chainId: state.chainId };
		},
		async disconnect() {},
		async getAccounts() {
			return state.accounts;
		},
		async getChainId() {
			return state.chainId;
		},
		async getProvider() {
			return wallet;
		},
		async isAuthorized() {
			return true;
		},
		onAccountsChanged(accounts) {
			config.emitter.emit('change', { accounts });
		},
		onChainChanged(chainId) {
			config.emitter.emit('change', { chainId: Number(chainId) });
		},
		onDisconnect() {
			config.emitter.emit('disconnect');
		}
	}));
	const config = createConfig({
		chains: [mainnet, optimism],
		connectors: [connector],
		storage: null,
		transports: { [mainnet.id]: nodeTransport(nodes[1]), [optimism.id]: nodeTransport(nodes[10]) }
	});
	return {
		config,
		nodes,
		wallet,
		/** The user picks another account in the wallet, which tells the app. */
		switchAccount(address) {
			state.accounts = [address];
			config.connectors[0].onAccountsChanged([address]);
		},
		/** The user picks another network in the wallet, which tells the app. */
		switchChain(id) {
			state.chainId = id;
			config.connectors[0].onChainChanged(hex(id));
		},
		async connect() {
			await connect(config, { connector: config.connectors[0] });
			for (const node of [wallet, nodes[1], nodes[10]]) node.log.length = 0;
		}
	};
}

const requests = (node) =>
	node.log.map((entry) => `${entry.method}(${short(entry.params)})`).join('  ') || 'none';
function report(w) {
	say(`  asked of the wallet: ${requests(w.wallet)}`);
	say(`  asked of the public node (chain 1): ${requests(w.nodes[1])}`);
	if (w.nodes[10].log.length)
		say(`  asked of the public node (chain 10): ${requests(w.nodes[10])}`);
}
async function attempt(label, fn) {
	try {
		const value = await fn();
		say(`${label}: returned ${typeof value === 'string' ? value.slice(0, 8) + '…' : 'a result'}`);
		return value;
	} catch (error) {
		say(`${label}: threw ${describeError(error)}`);
	}
}

section('A. wagmi writeContract for a call that would revert, wallet on the right chain');
{
	const w = world({ reverts: true });
	await w.connect();
	await attempt('writeContract(config, call)', () => writeContract(w.config, transfer));
	report(w);
}

section('B. wagmi simulateContract first, for the same reverting call');
{
	const w = world({ reverts: true });
	await w.connect();
	await attempt('simulateContract(config, call)', () => simulateContract(w.config, transfer));
	report(w);
}

section('C. wagmi simulateContract, then writeContract(request): what is carried over');
{
	const w = world();
	await w.connect();
	const { request } = await simulateContract(w.config, transfer);
	say(`request keys: ${Object.keys(request).join(', ')}`);
	say(
		`request.account=${JSON.stringify(request.account)} request.chainId=${request.chainId} request.gas=${request.gas} request.nonce=${request.nonce}`
	);
	say(`the simulation's eth_call: ${short(w.nodes[1].log.at(-1).params)}`);
	await attempt('writeContract(config, request)', () => writeContract(w.config, request));
	say(`the wallet was sent: ${JSON.stringify(w.wallet.log.at(-1).params[0])}`);
}

section('D. the chain: the wallet moves to chain 10 after the app connected on chain 1');
{
	const w = world();
	await w.connect();
	w.switchChain(10);
	await attempt('writeContract(config, call) with no chainId', () =>
		writeContract(w.config, transfer)
	);
	report(w);
	say(`  chainId in what the wallet was sent: ${w.wallet.log.at(-1).params[0].chainId}`);
}
{
	const w = world();
	await w.connect();
	w.switchChain(10);
	await attempt('writeContract(config, { …call, chainId: 1 })', () =>
		writeContract(w.config, { ...transfer, chainId: 1 })
	);
	report(w);
}
{
	const w = world();
	await w.connect();
	const { request } = await simulateContract(w.config, transfer);
	w.switchChain(10);
	await attempt(
		'simulate with no chainId on chain 1, wallet moves to 10, writeContract(config, request)',
		() => writeContract(w.config, request)
	);
	say(`  asked of the wallet: ${requests(w.wallet)}`);
}
{
	const w = world();
	await w.connect();
	const { request } = await simulateContract(w.config, { ...transfer, chainId: 1 });
	w.switchChain(10);
	await attempt(
		'simulate with chainId: 1, wallet moves to 10, writeContract(config, request)',
		() => writeContract(w.config, request)
	);
	say(`  asked of the wallet: ${requests(w.wallet)}`);
}
{
	const w = world();
	await w.connect();
	w.switchChain(10);
	await attempt('wallet already on 10: simulateContract(config, call) with no chainId', () =>
		simulateContract(w.config, transfer)
	);
	report(w);
}

section('E. the account: the wallet moves from Alice to Bob between simulate and write');
{
	const w = world();
	await w.connect();
	const { request } = await simulateContract(w.config, transfer);
	w.switchAccount(BOB);
	await attempt('writeContract(config, request)', () => writeContract(w.config, request));
	say(`  asked of the wallet: ${requests(w.wallet)}`);
}
{
	const w = world();
	await w.connect();
	w.switchAccount(BOB);
	await attempt('writeContract(config, call) with no account, after the move', () =>
		writeContract(w.config, transfer)
	);
	say(`  from in what the wallet was sent: ${w.wallet.log.at(-1).params[0].from}`);
}

section('F. viem alone, wallet client over the wallet (a json-rpc account)');
{
	const w = world({ reverts: true });
	const client = createWalletClient({
		account: ALICE,
		chain: mainnet,
		transport: nodeTransport(w.wallet)
	});
	await attempt('walletClient.writeContract(call), call would revert', () =>
		client.writeContract(transfer)
	);
	say(`  asked of the wallet: ${requests(w.wallet)}`);
}
{
	const w = world();
	const client = createWalletClient({
		account: ALICE,
		chain: optimism,
		transport: nodeTransport(w.wallet)
	});
	await attempt('walletClient of chain 10 while the wallet is on chain 1', () =>
		client.writeContract(transfer)
	);
	say(`  asked of the wallet: ${requests(w.wallet)}`);
}

section('G. viem alone, a local account (a private key): the node is the transport');
{
	const w = world({ reverts: true });
	const account = privateKeyToAccount(`0x${'1'.repeat(64)}`);
	const client = createWalletClient({
		account,
		chain: mainnet,
		transport: nodeTransport(w.nodes[1])
	});
	await attempt('walletClient.writeContract(call), call would revert', () =>
		client.writeContract(transfer)
	);
	say(
		`  asked of the node: ${[...new Set(w.nodes[1].log.map((entry) => entry.method))].join(', ')}`
	);
}

section("H. aside: a revert answered by a `custom` transport with viem's default retries");
{
	// What the other scenarios switch off (lib/harness.mjs explains why).
	const w = world({ reverts: true });
	const client = createPublicClient({ chain: mainnet, transport: custom(w.nodes[1]) });
	const started = Date.now();
	await attempt(
		'publicClient.simulateContract(call) over custom(provider), default retryCount',
		() => client.simulateContract({ ...transfer, account: ALICE })
	);
	say(
		`  eth_call requests: ${w.nodes[1].count('eth_call')}, over ${Date.now() - started} ms of real time (viem waits 150, 300 and 600 ms between them)`
	);
}

// Question 2 (W2): what a read gets right after waitForTransactionReceipt
// resolves, when the receipt came from a node at block N and the read is
// answered by a node still at N-1 (two nodes behind one URL). And whether
// wagmi's receipt query invalidates any other query.
import { QueryClient, QueryObserver } from '@tanstack/query-core';
import {
	createConfig,
	readContract as wagmiRead,
	waitForTransactionReceipt as wagmiWait
} from '@wagmi/core';
import {
	hashFn,
	readContractQueryOptions,
	waitForTransactionReceiptQueryOptions
} from '@wagmi/core/query';
import { createPublicClient, encodeFunctionResult, erc20Abi, multicall3Abi } from 'viem';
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
header('02-reads-after-receipt', 'viem', '@wagmi/core', '@tanstack/query-core');

const HASH = hash(0xaa);
const word = (n) => `0x${BigInt(n).toString(16).padStart(64, '0')}`;
const BALANCE_BEFORE = 100;
const BALANCE_AFTER = 40;
const MINED_AT = 12_000; // block 101 on node A
const B_CATCHES_UP_AT = 15_000; // node B gets block 101 three seconds later

/**
 * One URL, two nodes. Node A has block 101 (the transaction's) from t=12 s.
 * Node B gets it at t=15 s. The balancer sends state reads (eth_call) to B and
 * everything else to A.
 */
function balancedNodes() {
	const t0 = Date.now();
	const now = () => Date.now() - t0;
	const headA = () => (now() >= MINED_AT ? 101 : 100);
	const headB = () => (now() >= B_CATCHES_UP_AT ? 101 : 100);
	const node = fakeNode({
		eth_chainId: () => '0x1',
		eth_blockNumber: () => hex(headA()),
		eth_getTransactionByHash: () => rpcTx({ hash: HASH, blockNumber: headA() >= 101 ? 101 : null }),
		eth_getTransactionReceipt: () =>
			headA() >= 101 ? rpcReceipt({ hash: HASH, blockNumber: 101 }) : null,
		eth_getBlockByNumber: ([n]) => rpcBlock(Number(BigInt(n)), []),
		eth_call: ([call, block], entry) => {
			entry.servedBy = `node B at block ${headB()}`;
			if (typeof block === 'string' && block.startsWith('0x') && Number(BigInt(block)) > headB())
				throw new RpcError(-32000, 'header not found');
			const balance = word(headB() >= 101 ? BALANCE_AFTER : BALANCE_BEFORE);
			// wagmi's client batches reads into one Multicall3 `aggregate3` by default.
			if (call.to.toLowerCase() === mainnet.contracts.multicall3.address.toLowerCase()) {
				entry.servedBy += ', as a multicall';
				return encodeFunctionResult({
					abi: multicall3Abi,
					functionName: 'aggregate3',
					result: [{ success: true, returnData: balance }]
				});
			}
			return balance;
		}
	});
	node.now = now;
	return node;
}

const balanceOf = {
	abi: erc20Abi,
	address: ADDR.token,
	functionName: 'balanceOf',
	args: [ADDR.alice]
};
const callsOf = (node) => node.log.filter((entry) => entry.method === 'eth_call');
const lastCall = (node) => callsOf(node).at(-1);
/** Awaits a promise that needs the virtual clock to move (a batched read). */
async function settle(promise) {
	const state = await runUntilSettled(clock, follow(promise), 5_000, 1);
	if (state.status === 'rejected') throw state.error;
	return state.value;
}

section('A. viem: wait for the receipt, then read at once');
{
	const node = balancedNodes();
	const client = createPublicClient({ chain: mainnet, transport: nodeTransport(node) });
	say(`before sending: balanceOf = ${await client.readContract(balanceOf)}`);
	const wait = await runUntilSettled(
		clock,
		follow(client.waitForTransactionReceipt({ hash: HASH })),
		60_000,
		100
	);
	say(
		`receipt resolved at t=${node.now()}: status=${wait.value.status} blockNumber=${wait.value.blockNumber}`
	);
	const resolvedAt = node.log.length;
	const read = await client.readContract(balanceOf);
	const call = lastCall(node);
	say(`read right after: balanceOf = ${read} (the transaction moved it to ${BALANCE_AFTER})`);
	say(
		`  that eth_call's block parameter: ${JSON.stringify(call.params[1])}; served by ${call.servedBy}`
	);
	say(
		`  requests between the receipt and the read: ${JSON.stringify(node.log.slice(resolvedAt).map((entry) => entry.method))}`
	);

	const pinned = follow(client.readContract({ ...balanceOf, blockNumber: wait.value.blockNumber }));
	await clock.tickAsync(0);
	say(
		`read pinned by hand to receipt.blockNumber, same moment: ${pinned.status === 'rejected' ? describeError(pinned.error) : pinned.value}`
	);
	say(
		`  details: ${pinned.error?.details ?? pinned.error?.cause?.details ?? '-'}; eth_call requests made for it: ${callsOf(node).length - 2}`
	);

	await clock.tickAsync(B_CATCHES_UP_AT - node.now() + 1);
	say(
		`read at t=${node.now()}, once node B has the block: balanceOf = ${await client.readContract(balanceOf)}`
	);
}

section('B. viem: a transaction already mined when the wait starts');
{
	const node = balancedNodes();
	const client = createPublicClient({ chain: mainnet, transport: nodeTransport(node) });
	await clock.tickAsync(MINED_AT + 500);
	const from = node.log.length;
	const wait = await runUntilSettled(
		clock,
		follow(client.waitForTransactionReceipt({ hash: HASH })),
		60_000,
		100
	);
	say(
		`requests the wait made: ${JSON.stringify(node.log.slice(from).map((entry) => entry.method))}`
	);
	say(
		`resolved with blockNumber=${wait.value.blockNumber}; balanceOf right after = ${await client.readContract(balanceOf)} (${lastCall(node).servedBy})`
	);
}

section('C. wagmi actions: the same sequence');
{
	const node = balancedNodes();
	const config = createConfig({
		chains: [mainnet],
		transports: { [mainnet.id]: nodeTransport(node) }
	});
	const wait = await runUntilSettled(clock, follow(wagmiWait(config, { hash: HASH })), 60_000, 100);
	say(
		`receipt resolved at t=${node.now()}: blockNumber=${wait.value.blockNumber} chainId=${wait.value.chainId}`
	);
	say(
		`readContract right after: balanceOf = ${await settle(wagmiRead(config, balanceOf))} (block parameter ${JSON.stringify(lastCall(node).params[1])}; ${lastCall(node).servedBy})`
	);
}

section('D. wagmi query options on a QueryClient: does the receipt query touch the balance query?');
{
	const node = balancedNodes();
	const config = createConfig({
		chains: [mainnet],
		transports: { [mainnet.id]: nodeTransport(node) }
	});
	const queryClient = new QueryClient({
		defaultOptions: { queries: { queryKeyHashFn: hashFn, retry: false } }
	});
	const balanceQuery = readContractQueryOptions(config, balanceOf);
	// A mounted observer, as a component showing the balance would be.
	const observer = new QueryObserver(queryClient, balanceQuery);
	const unsubscribe = observer.subscribe(() => {});
	await clock.tickAsync(10);
	say(
		`balance query, mounted: data=${observer.getCurrentResult().data} eth_call requests so far=${callsOf(node).length}`
	);

	const receiptQuery = waitForTransactionReceiptQueryOptions(config, { hash: HASH });
	const wait = await runUntilSettled(
		clock,
		follow(queryClient.fetchQuery(receiptQuery)),
		60_000,
		100
	);
	say(`receipt query resolved at t=${node.now()}: blockNumber=${wait.value.blockNumber}`);
	const state = queryClient.getQueryState(balanceQuery.queryKey);
	say(
		`balance query after it: data=${state.data} isInvalidated=${state.isInvalidated} fetchStatus=${state.fetchStatus} eth_call requests so far=${callsOf(node).length}`
	);

	await settle(queryClient.invalidateQueries({ queryKey: balanceQuery.queryKey }));
	const after = queryClient.getQueryState(balanceQuery.queryKey);
	say(
		`the app invalidates the balance query by hand at t=${node.now()}: data=${after.data} isInvalidated=${after.isInvalidated} (${lastCall(node).servedBy}, block parameter ${JSON.stringify(lastCall(node).params[1])})`
	);
	await clock.tickAsync(B_CATCHES_UP_AT);
	say(
		`20 s later, nothing else asked: data=${queryClient.getQueryState(balanceQuery.queryKey).data} eth_call requests so far=${callsOf(node).length}`
	);
	unsubscribe();
	queryClient.clear();
}

section('E. viem getBlockNumber right after the wait');
{
	const node = balancedNodes();
	const client = createPublicClient({ chain: mainnet, transport: nodeTransport(node) });
	const wait = await runUntilSettled(
		clock,
		follow(client.waitForTransactionReceipt({ hash: HASH })),
		60_000,
		100
	);
	const before = node.count('eth_blockNumber');
	const number = await settle(client.getBlockNumber());
	say(
		`receipt.blockNumber=${wait.value.blockNumber}; getBlockNumber()=${number}, answered from the cache the wait's own poll filled: ${node.count('eth_blockNumber') === before}`
	);
}

clock.uninstall();

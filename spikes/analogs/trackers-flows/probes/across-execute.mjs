// PROBE across-execute: @across-protocol/app-sdk 0.6.1, executeQuote and waitForDepositTx with fake viem clients.
// Real: executeQuote, simulateApproveTx, simulateDepositTx, waitForDepositTx (src/actions/).
// Fake: the wallet client and the public clients, plain objects with the few methods those functions call.
import { executeQuote, waitForDepositTx } from '@across-protocol/app-sdk';
import { maxUint256 } from 'viem';

console.log('PROBE across-execute');

const ACCOUNT = '0x00000000000000000000000000000000000000aa';
const deposit = {
	originChainId: 1,
	destinationChainId: 10,
	inputToken: '0x00000000000000000000000000000000000000c1',
	outputToken: '0x00000000000000000000000000000000000000c2',
	inputAmount: 1_000_000n,
	outputAmount: 990_000n,
	recipient: ACCOUNT,
	message: '0x',
	isNative: false,
	spokePoolAddress: '0x00000000000000000000000000000000000000d1',
	fillDeadline: 2_000_000_000,
	exclusiveRelayer: '0x0000000000000000000000000000000000000000',
	exclusivityDeadline: 0,
	quoteTimestamp: 1_900_000_000
};

function world({
	allowance = 0n,
	approveReceipt = 'success',
	depositSimulation = 'ok',
	chainId = 1
} = {}) {
	const log = { writes: [], simulations: [], allowanceReads: 0 };
	const walletClient = {
		account: { address: ACCOUNT, type: 'json-rpc' },
		getChainId: async () => chainId,
		switchChain: async () => {},
		writeContract: async (request) => {
			log.writes.push(
				`${request.functionName}(${request.functionName === 'approve' ? request.args[1] : '...'})`
			);
			return `0xhash${log.writes.length}`;
		}
	};
	const originClient = {
		chain: { id: 1 },
		readContract: async () => {
			log.allowanceReads += 1;
			return typeof allowance === 'function' ? allowance(log) : allowance;
		},
		simulateContract: async (request) => {
			log.simulations.push(request.functionName);
			if (request.functionName === 'deposit' && depositSimulation !== 'ok')
				throw new Error(depositSimulation);
			return { request };
		},
		waitForTransactionReceipt: async ({ hash }) => ({
			status: approveReceipt,
			transactionHash: hash,
			logs: [],
			blockNumber: 1n
		})
	};
	const destinationClient = { getBlockNumber: async () => 100n };
	return { log, walletClient, originClient, destinationClient };
}

const progressLine = (events) => events.map((p) => `${p.step}:${p.status}`).join(' → ');

async function run(label, options, params = {}) {
	const w = world(options);
	const events = [];
	const result = await executeQuote({
		integratorId: '0xdead',
		deposit,
		walletClient: w.walletClient,
		originClient: w.originClient,
		destinationClient: w.destinationClient,
		throwOnError: false,
		onProgress: (p) => events.push(p),
		...params
	});
	console.log(label);
	console.log(`   progress: ${progressLine(events)}`);
	console.log(
		`   wallet writes: [${w.log.writes.join(', ')}]; error: ${result.error ? JSON.stringify(result.error.message.split('\n')[0]) : 'none'}`
	);
	return { w, events, result };
}

// --- 1. The approval: its amount, and what a reverted approval is taken for
{
	const { events } = await run(
		'1. allowance 0, approval receipt reverted, deposit simulation refuses',
		{
			approveReceipt: 'reverted',
			depositSimulation: 'execution reverted: allowance'
		}
	);
	const approved = events.find((p) => p.step === 'approve' && p.status === 'txSuccess');
	console.log(
		`   approve "txSuccess" carries a receipt with status "${approved?.txReceipt.status}"; approvalAmount=${approved?.meta.approvalAmount} (inputAmount=${deposit.inputAmount})`
	);
}
{
	const { events } = await run(
		'2. the same with infiniteApproval: true',
		{ depositSimulation: 'stop here' },
		{ infiniteApproval: true }
	);
	const pending = events.find((p) => p.step === 'approve' && p.status === 'simulationPending');
	console.log(`   approvalAmount is maxUint256: ${pending?.meta.approvalAmount === maxUint256}`);
}

// --- 2. Asked again after the deposit failed: what is sent a second time
{
	await run('3. asked again once the allowance is there', {
		allowance: 1_000_000n,
		depositSimulation: 'stop here'
	});
}

// --- 3. The signer
{
	await run('4. wallet on chain 10, quote for chain 1', { chainId: 10 });
}

// --- 4. The deposit's receipt: a revert and a cancellation
{
	const reverted = { status: 'reverted', transactionHash: '0xdep', logs: [], blockNumber: 1n };
	// What viem's waitForTransactionReceipt hands back for a cancelled transaction: the receipt of the transaction that
	// replaced it, a transfer of nothing to oneself, mined successfully, under another hash
	const cancelled = { status: 'success', transactionHash: '0xother', logs: [], blockNumber: 1n };
	for (const [name, receipt] of [
		['reverted', reverted],
		['cancelled (replaced by a self-transfer)', cancelled]
	]) {
		const publicClient = { chain: { id: 1 }, waitForTransactionReceipt: async () => receipt };
		const error = await waitForDepositTx({
			transactionHash: '0xdep',
			originChainId: 1,
			publicClient
		}).catch((e) => e);
		console.log(
			`5. waitForDepositTx, receipt ${name}: ${error.constructor.name} ${JSON.stringify(error.name)}: ${JSON.stringify(error.message)}`
		);
	}
}

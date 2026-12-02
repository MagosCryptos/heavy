// PROBE safe-apps-provider: @safe-global/safe-apps-provider 0.18.6 (with @safe-global/safe-apps-sdk 9.1.0), the
// EIP-1193 provider an app gets when it runs inside the Safe web app.
// Real: SafeAppProvider.request (src/provider.ts).
// Fake: the Safe Apps SDK object behind it (what the Safe web app and its services answer).
import { SafeAppProvider } from '@safe-global/safe-apps-provider';

console.log('PROBE safe-apps-provider');

const SAFE = '0x00000000000000000000000000000000000000a5';
const SAFE_TX_HASH = '0x' + '5a'.repeat(32);
const EXECUTING_HASH = '0x' + 'e1'.repeat(32);

/** What the services say of the proposal, set by each scenario. */
const service = { txStatus: 'AWAITING_CONFIRMATIONS', txHash: null };
const asked = [];
const sdk = {
	txs: {
		send: async ({ txs }) => {
			asked.push(`txs.send(${txs.length})`);
			return { safeTxHash: SAFE_TX_HASH };
		},
		getBySafeTxHash: async (hash) => {
			asked.push('txs.getBySafeTxHash');
			if (hash !== SAFE_TX_HASH) throw new Error('not a safeTxHash');
			return {
				txStatus: service.txStatus,
				txHash: service.txHash,
				txData: { dataDecoded: { method: 'transfer' } }
			};
		}
	},
	eth: {
		getTransactionReceipt: async ([hash]) => {
			asked.push(
				`eth.getTransactionReceipt(${hash === EXECUTING_HASH ? 'executing hash' : hash === SAFE_TX_HASH ? 'safeTxHash' : hash})`
			);
			// The transaction that calls execTransaction on the Safe: mined, and its own status is success whether the
			// Safe's inner call succeeded (ExecutionSuccess) or not (ExecutionFailure)
			return hash === EXECUTING_HASH
				? {
						transactionHash: EXECUTING_HASH,
						status: '0x1',
						blockHash: '0xb',
						blockNumber: '0x10',
						gasUsed: '0x5208',
						logs: []
					}
				: null;
		},
		getTransactionByHash: async () => null
	}
};

const provider = new SafeAppProvider({ safeAddress: SAFE, chainId: 1 }, sdk);
const short = (h) =>
	h === SAFE_TX_HASH ? 'safeTxHash' : h === EXECUTING_HASH ? 'executing hash' : h;

// --- 1. What eth_sendTransaction answers
const sent = await provider.request({
	method: 'eth_sendTransaction',
	params: [{ from: SAFE, to: SAFE, data: '0x' }]
});
console.log(`1. eth_sendTransaction answers the ${short(sent)} (asked: ${asked.join(', ')})`);
const byHash = await provider.request({ method: 'eth_getTransactionByHash', params: [sent] });
console.log(
	`   eth_getTransactionByHash(that) while proposed: hash=${short(byHash.hash)} blockNumber=${byHash.blockNumber} nonce=${byHash.nonce}`
);
console.log(
	`   eth_getTransactionReceipt(that) while proposed: ${JSON.stringify(await provider.request({ method: 'eth_getTransactionReceipt', params: [sent] }))}`
);

// --- 2. Once executed, with the Safe's inner call failed
service.txStatus = 'FAILED';
service.txHash = EXECUTING_HASH;
asked.length = 0;
const receipt = await provider.request({ method: 'eth_getTransactionReceipt', params: [sent] });
console.log(
	`2. executed, services say txStatus=FAILED: eth_getTransactionReceipt(safeTxHash) answers transactionHash=${short(receipt.transactionHash)} status=${receipt.status}`
);
console.log(`   (asked: ${asked.join(', ')})`);

// --- 3. The same request through EIP-5792
const { id } = await provider.request({
	method: 'wallet_sendCalls',
	params: [{ from: SAFE, chainId: '0x1', calls: [{ to: SAFE, data: '0x' }] }]
});
console.log(`3. wallet_sendCalls answers id=${short(id)}`);
for (const txStatus of [
	'AWAITING_CONFIRMATIONS',
	'AWAITING_EXECUTION',
	'SUCCESS',
	'CANCELLED',
	'FAILED'
]) {
	service.txStatus = txStatus;
	service.txHash = ['SUCCESS', 'FAILED'].includes(txStatus) ? EXECUTING_HASH : null;
	const status = await provider.request({ method: 'wallet_getCallsStatus', params: [id] });
	const r = status.receipts?.[0];
	console.log(
		`   wallet_getCallsStatus with txStatus=${txStatus}: status=${status.status}${r ? ` receipt.status=${r.status} receipt.transactionHash=${short(r.transactionHash)}` : ' no receipts'}`
	);
}

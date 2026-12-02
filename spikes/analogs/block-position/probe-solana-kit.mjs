// @solana/kit 8.6.0: a value fed by one fetch and one subscription, each answer
// stamped with the slot it was read at (context.slot); what happens to an answer
// older than the one held. And how the node's "behind minContextSlot" error reads.
// Fake request objects; no network.
import {
	createAsyncGeneratorWithInitialValueAndSlotTracking,
	getSolanaErrorFromJsonRpcError,
	isSolanaError,
	SOLANA_ERROR__JSON_RPC__SERVER_ERROR_MIN_CONTEXT_SLOT_NOT_REACHED
} from '@solana/kit';

console.log('PROBE solana-kit');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// --- A. the fetch is answered by a node behind the one that pushes --------------
{
	const abort = new AbortController();
	const notifications = (async function* () {
		yield { context: { slot: 100n }, value: 'pushed at slot 100' };
		await sleep(40);
		yield { context: { slot: 99n }, value: 'pushed at slot 99 (out of order)' };
		await sleep(20);
		yield { context: { slot: 100n }, value: 'pushed at slot 100 again, other value' };
		await sleep(20);
		yield { context: { slot: 101n }, value: 'pushed at slot 101' };
	})();
	const generator = createAsyncGeneratorWithInitialValueAndSlotTracking({
		abortSignal: abort.signal,
		rpcRequest: {
			// the one-shot fetch lands after the first push, from a node 10 slots behind
			send: async () => {
				await sleep(20);
				return { context: { slot: 90n }, value: 'fetched at slot 90' };
			}
		},
		rpcSubscriptionRequest: { subscribe: async () => notifications },
		rpcValueMapper: (v) => v,
		rpcSubscriptionValueMapper: (v) => v
	});
	console.log(
		'A arrivals, in order: push@100, fetch@90, push@99, push@100 (other value), push@101'
	);
	for await (const item of generator) {
		console.log(`A yielded: slot ${item.context.slot} "${item.value}"`);
	}
	console.log('A the shape of what is yielded: { context: { slot }, value }');
}

// --- B. the fetch is ahead of the subscription -----------------------------------
{
	const abort = new AbortController();
	const notifications = (async function* () {
		await sleep(20);
		yield { context: { slot: 100n }, value: 'pushed at slot 100' };
		await sleep(20);
		yield { context: { slot: 105n }, value: 'pushed at slot 105' };
	})();
	const generator = createAsyncGeneratorWithInitialValueAndSlotTracking({
		abortSignal: abort.signal,
		rpcRequest: { send: async () => ({ context: { slot: 103n }, value: 'fetched at slot 103' }) },
		rpcSubscriptionRequest: { subscribe: async () => notifications },
		rpcValueMapper: (v) => v,
		rpcSubscriptionValueMapper: (v) => v
	});
	console.log('B arrivals, in order: fetch@103, push@100, push@105');
	for await (const item of generator)
		console.log(`B yielded: slot ${item.context.slot} "${item.value}"`);
}

// --- C. the node's answer to a read whose minContextSlot it has not reached ------
{
	// the error object an Agave node returns (rpc-client-api/src/custom_error.rs)
	const fromNode = {
		code: -32016,
		message: 'Minimum context slot has not been reached',
		data: { contextSlot: 90 }
	};
	const error = getSolanaErrorFromJsonRpcError(fromNode);
	console.log('C error name:', error.name, '| code:', error.context.__code);
	console.log(
		'C is MIN_CONTEXT_SLOT_NOT_REACHED:',
		isSolanaError(error, SOLANA_ERROR__JSON_RPC__SERVER_ERROR_MIN_CONTEXT_SLOT_NOT_REACHED)
	);
	console.log('C error.context.contextSlot (the slot the node was at):', error.context.contextSlot);
	console.log('C message:', error.message);
}
process.exit(0);

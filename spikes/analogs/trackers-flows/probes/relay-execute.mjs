// PROBE relay-execute: @relayprotocol/relay-sdk 9.0.2, execute() driven with a fake wallet adapter.
// Real: execute, executeSteps, sendTransactionSafely (actions/execute.ts, utils/executeSteps/, utils/transaction.ts).
// Fake: the AdaptedWallet (what a wallet and a chain answer) and the HTTP layer: the SDK's own axios instance gets an
// adapter that records each request and answers 200 with nothing, and global fetch is refused, so nothing leaves.
import { axios, createClient, execute } from '@relayprotocol/relay-sdk';

console.log('PROBE relay-execute');

const http = [];
axios.defaults.adapter = async (config) => {
	http.push(`${config.method?.toUpperCase()} ${config.url}`);
	return { data: {}, status: 200, statusText: 'OK', headers: {}, config };
};
globalThis.fetch = async (url) => {
	http.push(`fetch ${url}`);
	throw new Error('no network in a probe');
};
const { log, warn, error } = console;
const quiet = async (fn) => {
	console.log = console.warn = console.error = () => {};
	try {
		return await fn();
	} finally {
		Object.assign(console, { log, warn, error });
	}
};

createClient({ baseApiUrl: 'https://api.probe.invalid', source: 'probe' });

const SENDER = '0x00000000000000000000000000000000000000aa';

/** A fake wallet. `script` decides what each send and each wait for a receipt does. */
function fakeWallet(script = {}) {
	const sent = [];
	return {
		sent,
		vmType: 'evm',
		getChainId: async () => script.chainId ?? 1,
		address: async () => script.address ?? SENDER,
		switchChain: async () => {},
		handleSignMessageStep: async () => '0xsig',
		handleSendTransactionStep: async (_chainId, item, step) => {
			const n = sent.length + 1;
			if (script.failSend?.(n, step)) throw new Error(`wallet refused send #${n}`);
			sent.push(`${step.id}:${item.data.to}`);
			return `0xhash${n}`;
		},
		handleConfirmTransactionStep: async (hash, _chainId, onReplaced, onCancelled) => {
			const what = script.confirm?.(hash) ?? 'mined';
			if (what === 'repriced') onReplaced(`${hash}-repriced`);
			if (what === 'cancelled') {
				onCancelled();
				throw new Error('Transaction cancelled');
			}
			return {
				status: 'success',
				transactionHash: what === 'repriced' ? `${hash}-repriced` : hash,
				logs: []
			};
		}
	};
}

const step = (id, to) => ({
	id,
	action: id,
	description: id,
	kind: 'transaction',
	items: [{ status: 'incomplete', data: { from: SENDER, to, data: '0x', value: '0', chainId: 1 } }]
});
const makeQuote = () => ({
	steps: [
		step('approve', '0xtokenReset'),
		step('approve', '0xtokenSet'),
		step('deposit', '0xdepository')
	],
	fees: {},
	details: {
		sender: SENDER,
		recipient: SENDER,
		currencyIn: { currency: { chainId: 1 } },
		currencyOut: { currency: { chainId: 1 } }
	}
});
const itemStatuses = (steps) =>
	steps.map((s) => `${s.id}:${s.items.map((i) => i.status).join('/')}`).join(' ');

// --- 1. Two steps with one id run by position
{
	const wallet = fakeWallet();
	const { data } = await quiet(() => execute({ quote: makeQuote(), wallet }));
	log(`1. steps approve, approve, deposit: sent in order [${wallet.sent.join(', ')}]`);
	log(`   result: ${itemStatuses(data.steps)}; requests the SDK made: [${http.join(', ')}]`);
}

// --- 2. The third send fails; the page asks again
{
	const quote = makeQuote();
	const wallet = fakeWallet({ failSend: (n) => n === 3 });
	let last;
	const failed = await quiet(() =>
		execute({ quote, wallet, onProgress: (p) => (last = p) }).catch((e) => e)
	);
	log(`2. third send refused: rejected with "${failed.message}"; sent [${wallet.sent.join(', ')}]`);
	log(`   the quote object the page passed in: ${itemStatuses(quote.steps)}`);
	log(
		`   the steps of the last onProgress:    ${itemStatuses(last.steps)}; error on step: ${JSON.stringify(last.steps[2].error)}`
	);

	const again = fakeWallet();
	await quiet(() => execute({ quote, wallet: again }));
	log(`   execute again with the same quote object: sent [${again.sent.join(', ')}]`);

	const fromProgress = fakeWallet();
	// The failed step carries `error`; the items are what the SDK reads
	await quiet(() =>
		execute({
			quote: { ...quote, steps: last.steps.map((s) => ({ ...s, error: undefined })) },
			wallet: fromProgress
		})
	);
	log(`   execute with the steps of the last onProgress: sent [${fromProgress.sent.join(', ')}]`);
}

// --- 3. A speed-up and a cancellation
{
	const quote = makeQuote();
	quote.steps = [quote.steps[1]];
	const repriced = fakeWallet({ confirm: () => 'repriced' });
	let last;
	await quiet(() => execute({ quote, wallet: repriced, onProgress: (p) => (last = p) }));
	log(
		`3. repriced: item ends ${last.steps[0].items[0].status}, txHashes=${JSON.stringify(last.steps[0].items[0].txHashes?.map((t) => t.txHash))}`
	);

	const cancelled = fakeWallet({ confirm: () => 'cancelled' });
	const err = await quiet(() =>
		execute({ quote: makeQuoteOne(), wallet: cancelled, onProgress: (p) => (last = p) }).catch(
			(e) => e
		)
	);
	log(
		`   cancelled: rejected with "${err?.message ?? err}"; item ${last.steps[0].items[0].status}, step error ${JSON.stringify(last.steps[0].error)}`
	);
}
function makeQuoteOne() {
	const quote = makeQuote();
	quote.steps = [quote.steps[1]];
	return quote;
}

// --- 4. The signer: another account, another chain
{
	const other = fakeWallet({ address: '0x00000000000000000000000000000000000000bb' });
	await quiet(() => execute({ quote: makeQuoteOne(), wallet: other }));
	log(`4. wallet.address() is not the quote's sender: sent [${other.sent.join(', ')}] (no check)`);

	const wrongChain = fakeWallet({ chainId: 10 });
	const started = Date.now();
	const err = await quiet(() =>
		execute({ quote: makeQuoteOne(), wallet: wrongChain }).catch((e) => e)
	);
	log(
		`   wallet on chain 10, step for chain 1: rejected with ${JSON.stringify(String(err?.message ?? err).trim())} after ${Math.round((Date.now() - started) / 100) / 10}s; sent [${wrongChain.sent.join(', ')}]`
	);
}

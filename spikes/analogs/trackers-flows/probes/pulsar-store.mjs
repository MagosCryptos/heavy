// PROBE pulsar-store: @tuwaio/pulsar-core 0.12.5, its store driven with a fake chain adapter.
// Real: createPulsarStore (executeTxAction, the pool, followSpeedUp, persistence, initializeTransactionsPool).
// Fake: the adapter (wallet, chain check) and the tracker, which the probe finishes by hand through the store's own
// updateTxParams, the way the EVM tracker of @tuwaio/pulsar-evm does (trackers/storeCallbacks.ts).
import { OrbitAdapter } from '@tuwaio/orbit-core';
import { createPulsarStore, TransactionStatus, TransactionTracker } from '@tuwaio/pulsar-core';
import { createJSONStorage } from 'zustand/middleware';

console.log('PROBE pulsar-store');

const quiet = (fn) => {
	const { warn, error } = console;
	console.warn = console.error = () => {};
	return Promise.resolve(fn()).finally(() => Object.assign(console, { warn, error }));
};

/** A storage that outlives a store, as localStorage outlives a page. */
function memoryStorage() {
	const map = new Map();
	return {
		map,
		getItem: (k) => map.get(k) ?? null,
		setItem: (k, v) => void map.set(k, v),
		removeItem: (k) => void map.delete(k)
	};
}

/** A fake chain adapter. `trackers` holds one handle per tracked key, for the probe to finish it. */
function fakeAdapter() {
	const trackers = new Map();
	let started = 0;
	const adapter = {
		key: OrbitAdapter.EVM,
		getExplorerUrl: () => undefined,
		getConnectorInfo: () => ({
			walletAddress: '0x00000000000000000000000000000000000000aa',
			connectorType: 'evm:probe'
		}),
		checkChainForTx: async () => {},
		checkTransactionsTracker: ({ actionTxKey }) => ({
			txKey: actionTxKey,
			tracker: TransactionTracker.Ethereum
		}),
		checkAndInitializeTrackerInStore: ({ tx, updateTxParams, onSuccess, onError, onReplaced }) => {
			started += 1;
			trackers.set(tx.txKey, {
				succeed() {
					const updated = updateTxParams(tx.txKey, {
						status: TransactionStatus.Success,
						pending: false,
						isError: false
					});
					if (updated?.status === TransactionStatus.Success) onSuccess?.(updated);
				},
				replaced(reason, replacedTxHash) {
					const updated = updateTxParams(tx.txKey, {
						status: TransactionStatus.Replaced,
						pending: false,
						replacedReason: reason,
						replacedTxHash
					});
					if (updated?.status === TransactionStatus.Replaced) onReplaced?.(updated, tx);
				},
				fail() {
					const updated = updateTxParams(tx.txKey, {
						status: TransactionStatus.Failed,
						pending: false,
						isError: true
					});
					if (updated?.status === TransactionStatus.Failed)
						onError?.(new Error('reverted'), updated);
				}
			});
		}
	};
	return { adapter, trackers, started: () => started };
}

const params = { adapter: OrbitAdapter.EVM, desiredChainID: 1, type: 'probe', title: 'Probe' };
const flush = () => new Promise((r) => setTimeout(r, 0));
const row = (tx) =>
	tx &&
	`${tx.txKey} pending=${tx.pending} status=${tx.status ?? '-'} reason=${tx.replacedReason ?? '-'} replaces=${tx.replaces ?? '-'}`;

await quiet(async () => {
	// --- 1. The states of one record
	{
		const { adapter, trackers } = fakeAdapter();
		const store = createPulsarStore({
			name: 'p1',
			adapter,
			storage: createJSONStorage(memoryStorage)
		});
		const seen = [];
		let release;
		const wallet = new Promise((r) => (release = r));
		const done = store.getState().executeTxAction({ actionFunction: () => wallet, params });
		await flush();
		seen.push(
			`while the wallet is asked: initialTx.isInitializing=${store.getState().initialTx?.isInitializing}, pool size=${Object.keys(store.getState().transactionsPool).length}`
		);
		release('0x01');
		await done;
		seen.push(`after the hash: ${row(store.getState().transactionsPool['0x01'])}`);
		trackers.get('0x01').succeed();
		seen.push(`after the receipt: ${row(store.getState().transactionsPool['0x01'])}`);
		console.log('1. states of a record');
		for (const s of seen) console.log('   ' + s);
		console.log(`   TransactionStatus values: ${Object.values(TransactionStatus).join(', ')}`);
	}

	// --- 2. The page asks again: the same action, run twice
	{
		const { adapter } = fakeAdapter();
		const store = createPulsarStore({
			name: 'p2',
			adapter,
			storage: createJSONStorage(memoryStorage)
		});
		let sends = 0;
		const action = async () => `0x0${++sends}`;
		await store.getState().executeTxAction({ actionFunction: action, params });
		await store.getState().executeTxAction({ actionFunction: action, params });
		console.log(
			`2. executeTxAction twice with one action: the action ran ${sends} times, pool holds ${Object.keys(store.getState().transactionsPool).length} records`
		);

		// A rejected wallet prompt, then Retry as the adapters' retryTxAction does it (params.actionFunction names the first action)
		let attempts = 0;
		const flaky = async () => {
			attempts += 1;
			if (attempts === 1) throw new Error('User rejected');
			return '0x09';
		};
		await store
			.getState()
			.executeTxAction({ actionFunction: flaky, params })
			.catch(() => {});
		const afterReject =
			store.getState().initialTx?.error?.message ?? store.getState().initialTx?.error;
		await store
			.getState()
			.executeTxAction({ actionFunction: flaky, params: { ...params, actionFunction: flaky } });
		console.log(
			`   a rejected prompt leaves initialTx.error=${JSON.stringify(afterReject)}; the retry ran the action again (attempts=${attempts})`
		);
	}

	// --- 3. A speed-up is followed to the new hash, with the callbacks of the first call
	{
		const { adapter, trackers } = fakeAdapter();
		const store = createPulsarStore({
			name: 'p3',
			adapter,
			storage: createJSONStorage(memoryStorage)
		});
		const calls = [];
		await store.getState().executeTxAction({
			actionFunction: async () => '0xaaa',
			params,
			onSuccess: (tx) => calls.push(`onSuccess(${tx.txKey})`),
			onError: (_e, tx) => calls.push(`onError(${tx?.txKey})`),
			onReplaced: (tx) => calls.push(`onReplaced(${tx.txKey}, ${tx.replacedReason})`)
		});
		trackers.get('0xaaa').replaced('repriced', '0xbbb');
		await flush();
		const pool = store.getState().transactionsPool;
		console.log('3. speed-up (repriced)');
		console.log('   old: ' + row(pool['0xaaa']));
		console.log('   new: ' + row(pool['0xbbb']));
		console.log(`   a tracker was started for the new hash: ${trackers.has('0xbbb')}`);
		trackers.get('0xbbb')?.succeed();
		await flush();
		console.log('   new after its receipt: ' + row(store.getState().transactionsPool['0xbbb']));
		console.log('   callbacks of the first call: ' + calls.join(', '));
	}

	// --- 4. A cancellation is told apart: no new record, no success
	{
		const { adapter, trackers } = fakeAdapter();
		const store = createPulsarStore({
			name: 'p4',
			adapter,
			storage: createJSONStorage(memoryStorage)
		});
		const calls = [];
		await store.getState().executeTxAction({
			actionFunction: async () => '0xccc',
			params,
			onSuccess: (tx) => calls.push(`onSuccess(${tx.txKey})`),
			onError: (_e, tx) => calls.push(`onError(${tx?.txKey})`),
			onReplaced: (tx) => calls.push(`onReplaced(${tx.txKey}, ${tx.replacedReason})`)
		});
		trackers.get('0xccc').replaced('cancelled', '0xddd');
		await flush();
		const pool = store.getState().transactionsPool;
		console.log('4. cancellation');
		console.log('   old: ' + row(pool['0xccc']));
		console.log(
			`   record for the cancelling hash: ${pool['0xddd'] ? 'yes' : 'none'}; callbacks: ${calls.join(', ')}`
		);
	}

	// --- 5. What is stored, and what a reload does
	{
		const storage = memoryStorage();
		const first = fakeAdapter();
		const finished1 = [];
		const store1 = createPulsarStore({
			name: 'p5',
			adapter: first.adapter,
			storage: createJSONStorage(() => storage),
			onTxFinished: (tx) => finished1.push(tx.txKey)
		});
		const calls = [];
		await store1.getState().executeTxAction({
			actionFunction: async () => '0xeee',
			params: { ...params, payload: { amount: '5' } },
			onSuccess: (tx) => calls.push(`onSuccess(${tx.txKey})`)
		});
		const saved = JSON.parse(storage.map.get('p5'));
		console.log('5. persistence');
		console.log(
			`   storage key "p5" holds state keys: ${Object.keys(saved.state).sort().join(', ')}`
		);
		console.log(
			`   the saved record's fields: ${Object.keys(saved.state.transactionsPool['0xeee']).sort().join(', ')}`
		);

		// The reload: a new store over the same storage, with nothing of the first one's memory
		const second = fakeAdapter();
		const finished2 = [];
		const store2 = createPulsarStore({
			name: 'p5',
			adapter: second.adapter,
			storage: createJSONStorage(() => storage),
			onTxFinished: (tx) => finished2.push(`${tx.txKey}:${tx.status}`)
		});
		console.log(
			`   after a reload the pool is restored: ${row(store2.getState().transactionsPool['0xeee'])}; trackers started by creating the store: ${second.started()}`
		);
		await store2.getState().initializeTransactionsPool();
		await store2.getState().initializeTransactionsPool();
		console.log(`   initializeTransactionsPool twice started ${second.started()} tracker(s)`);
		second.trackers.get('0xeee').succeed();
		await flush();
		console.log(
			`   finished after the reload: onTxFinished saw [${finished2.join(', ')}]; the first page's onSuccess ran ${calls.length} times`
		);
	}
});

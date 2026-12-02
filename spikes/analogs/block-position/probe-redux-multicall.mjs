// @uniswap/redux-multicall 1.1.8: the reducer driven headless, then the Updater
// component driven under react-test-renderer with a fake multicall contract.
// No network. Timers longer than 500 ms are shortened 20x so the retry waits
// (1000-2500 ms in the library) end within the probe.
import React from 'react';
import TestRenderer, { act } from 'react-test-renderer';
import { Provider } from 'react-redux';
import { configureStore } from '@reduxjs/toolkit';
import { createMulticall } from '@uniswap/redux-multicall';

console.log('PROBE redux-multicall');

const realSetTimeout = globalThis.setTimeout;
globalThis.setTimeout = (fn, ms, ...rest) => realSetTimeout(fn, ms > 500 ? ms / 20 : ms, ...rest);
const sleep = (ms) => new Promise((r) => realSetTimeout(r, ms));
console.debug = () => {};
console.error = () => {};
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const CALL = { address: '0x00000000000000000000000000000000000000aa', callData: '0x18160ddd' };
const KEY = `${CALL.address}-${CALL.callData}`;

// --- A. the reducer alone -------------------------------------------------
{
	const multicall = createMulticall();
	const { reducer, actions } = multicall;
	let state = reducer(undefined, { type: '@@init' });
	const show = (label) => console.log(`A ${label}:`, JSON.stringify(state.callResults));

	state = reducer(
		state,
		actions.updateMulticallResults({ chainId: 1, blockNumber: 100, results: { [KEY]: '0xN' } })
	);
	show('answer from block 100 stored');
	state = reducer(
		state,
		actions.updateMulticallResults({ chainId: 1, blockNumber: 99, results: { [KEY]: '0xOLD' } })
	);
	show('answer from block 99 arrives after it');
	state = reducer(
		state,
		actions.updateMulticallResults({
			chainId: 1,
			blockNumber: 100,
			results: { [KEY]: '0xSAME-BLOCK' }
		})
	);
	show('a different answer for block 100 again');
	state = reducer(
		state,
		actions.updateMulticallResults({
			chainId: 5,
			blockNumber: 7,
			results: { [KEY]: '0xOTHER-CHAIN' }
		})
	);
	show('same call on chain 5');

	// a failed fetch for a newer block
	state = reducer(
		state,
		actions.fetchingMulticallResults({ chainId: 1, calls: [CALL], fetchingBlockNumber: 101 })
	);
	state = reducer(
		state,
		actions.errorFetchingMulticallResults({ chainId: 1, calls: [CALL], fetchingBlockNumber: 101 })
	);
	show('fetch for block 101 failed');

	state = reducer(
		state,
		actions.addMulticallListeners({ chainId: 1, calls: [CALL], options: { blocksPerFetch: 1 } })
	);
	state = reducer(
		state,
		actions.addMulticallListeners({ chainId: 1, calls: [CALL], options: { blocksPerFetch: 5 } })
	);
	console.log('A listeners:', JSON.stringify(state.callListeners));
}

// --- B. the Updater with a fake contract ------------------------------------
{
	const multicall = createMulticall();
	const store = configureStore({ reducer: { [multicall.reducerPath]: multicall.reducer } });
	const results = () => JSON.stringify(store.getState().multicall.callResults);

	const sent = [];
	const pending = new Map(); // blockTag -> { resolve }
	let headerNotFoundLeft = 2;
	const contract = {
		callStatic: {
			multicall(calls, overrides) {
				sent.push(overrides.blockTag);
				console.log(`B   contract.multicall(${calls.length} call, ${JSON.stringify(overrides)})`);
				if (overrides.blockTag === 100 && headerNotFoundLeft > 0) {
					headerNotFoundLeft--;
					return Promise.reject({ code: -32000, message: 'header not found' });
				}
				if (overrides.blockTag === 103)
					return Promise.reject({ code: -32000, message: 'header not found' });
				if (overrides.blockTag === 101)
					return new Promise((resolve) => pending.set(101, { resolve }));
				return Promise.resolve({
					blockNumber: 1, // what the contract says it ran at: never read by the library
					returnData: calls.map(() => ({
						success: true,
						gasUsed: { gte: () => false },
						returnData: `0xat${overrides.blockTag}`
					}))
				});
			}
		}
	};

	const tree = (chainId, latestBlockNumber) =>
		React.createElement(
			Provider,
			{ store },
			React.createElement(multicall.Updater, { chainId, latestBlockNumber, contract })
		);

	// React flushes state set inside an act() only when the act ends, so time passes in small acts.
	const settle = async (ms) => {
		for (let t = 0; t < ms; t += 20)
			await act(async () => {
				await sleep(20);
			});
	};

	let renderer;
	await act(async () => {
		renderer = TestRenderer.create(tree(1, 100));
	});
	await act(async () => {
		store.dispatch(
			multicall.actions.addMulticallListeners({
				chainId: 1,
				calls: [CALL],
				options: { blocksPerFetch: 1 }
			})
		);
	});
	console.log(
		'B listener added on chain 1, latestBlockNumber=100; the node answers "header not found" twice'
	);
	await settle(500);
	console.log('B after the retries:', results());

	console.log('B latestBlockNumber=101: the node never answers for 101');
	await act(async () => {
		renderer.update(tree(1, 101));
	});
	await settle(50);
	console.log('B while 101 is in flight:', results());

	console.log('B latestBlockNumber=102');
	await act(async () => {
		renderer.update(tree(1, 102));
	});
	await settle(50);
	console.log('B after 102 answered:', results());
	await act(async () => {
		pending.get(101).resolve({
			returnData: [{ success: true, gasUsed: { gte: () => false }, returnData: '0xat101-LATE' }]
		});
	});
	await settle(200);
	console.log('B after the late answer for 101:', results());

	console.log(
		'B latestBlockNumber=103: "header not found" every time; 20 ms later latestBlockNumber=104'
	);
	await act(async () => {
		renderer.update(tree(1, 103));
	});
	await settle(20);
	await act(async () => {
		renderer.update(tree(1, 104));
	});
	await settle(300);
	console.log('B after 104 answered:', results());

	console.log('B chain switch: chainId=5, latestBlockNumber=7 (no listener on chain 5 yet)');
	await act(async () => {
		renderer.update(tree(5, 7));
	});
	await act(async () => {
		store.dispatch(
			multicall.actions.addMulticallListeners({
				chainId: 5,
				calls: [CALL],
				options: { blocksPerFetch: 1 }
			})
		);
	});
	await settle(200);
	console.log('B after the switch:', results());
	console.log('B block tags sent, in order:', JSON.stringify(sent));
	await act(async () => {
		renderer.unmount();
	});
}
process.exit(0);

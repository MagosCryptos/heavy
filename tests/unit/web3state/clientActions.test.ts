import { describe, it, expect, vi, beforeEach } from 'vitest';

// viem's actions replaced by functions whose own name says nothing, as a
// built app's minified ones are: only the name the layer says finds a
// client's own action
const viem = vi.hoisted(() => ({
	estimateGas: vi.fn(),
	getBalance: vi.fn(),
	getBlock: vi.fn(),
	getBlockNumber: vi.fn(),
	getCode: vi.fn(),
	getTransaction: vi.fn(),
	getTransactionCount: vi.fn(),
	getTransactionReceipt: vi.fn(),
	multicall: vi.fn(),
	readContract: vi.fn(),
	simulateContract: vi.fn(),
	waitForTransactionReceipt: vi.fn()
}));
vi.mock('viem/actions', () => viem);

import * as asked from '#lib/web3state/clientActions.js';

/** viem's name of each action, by the name the layer asks it under */
const NAMES = {
	clientEstimateGas: 'estimateGas',
	clientGetBalance: 'getBalance',
	clientGetBlock: 'getBlock',
	clientGetBlockNumber: 'getBlockNumber',
	clientGetCode: 'getCode',
	clientGetTransaction: 'getTransaction',
	clientGetTransactionCount: 'getTransactionCount',
	clientGetTransactionReceipt: 'getTransactionReceipt',
	clientMulticall: 'multicall',
	clientReadContract: 'readContract',
	clientSimulateContract: 'simulateContract',
	clientWaitForTransactionReceipt: 'waitForTransactionReceipt'
} as const satisfies Record<keyof typeof asked, keyof typeof viem>;

const each = Object.entries(NAMES) as [keyof typeof asked, keyof typeof viem][];
const call = (name: keyof typeof asked, client: object, parameters: object) =>
	(asked[name] as unknown as (client: object, parameters: object) => unknown)(client, parameters);

describe('viem’s actions as the layer asks them of a client', () => {
	beforeEach(() => {
		for (const action of Object.values(viem)) action.mockReset();
	});

	it('names every action the layer takes from viem', () => {
		expect(Object.keys(asked).sort()).toEqual(Object.keys(NAMES).sort());
	});

	it.each(each)('%s asks a client with no action of its own for viem’s %s', (name, viemName) => {
		const client = { uid: 'bare' };
		const parameters = { some: 'parameters' };
		viem[viemName].mockReturnValue('viem answered');
		expect(call(name, client, parameters)).toBe('viem answered');
		expect(viem[viemName]).toHaveBeenCalledExactlyOnceWith(client, parameters);
	});

	it.each(each)('%s asks a client that has its own %s for that one', (name, viemName) => {
		const own = vi.fn().mockReturnValue('the client answered');
		const client = { uid: 'extended', [viemName]: own };
		const parameters = { some: 'parameters' };
		expect(call(name, client, parameters)).toBe('the client answered');
		expect(own).toHaveBeenCalledExactlyOnceWith(parameters);
		expect(viem[viemName]).not.toHaveBeenCalled();
	});
});

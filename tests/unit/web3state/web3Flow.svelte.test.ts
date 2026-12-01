import { describe, it, expect, vi, beforeEach } from 'vitest';
import { configure, Web3Flow, type Web3FlowStepOptions } from '#lib/web3state/index.js';

// One flow with nothing of the app behind it: a signer the test holds, a
// chain, and a describer. What the layer is told is all it knows.

vi.mock('@wagmi/core', () => ({
	waitForTransactionReceipt: vi.fn().mockResolvedValue({ status: 'success', logs: [] }),
	getTransactionReceipt: vi.fn().mockRejectedValue(new Error('receipt not found')),
	getBlockNumber: vi.fn().mockResolvedValue(0n)
}));

const ALICE = '0x00000000000000000000000000000000000a11ce' as const;
const BOB = '0x0000000000000000000000000000000000000b0b' as const;

const signer = { account: ALICE as `0x${string}` | null, chainId: 1 };
const watching = new Set<() => void>();
let waiting = 0;

beforeEach(() => {
	signer.account = ALICE;
	signer.chainId = 1;
	watching.clear();
	waiting = 0;
	configure({
		flows: {
			wagmi: {} as never,
			signer: {
				account: () => signer.account,
				chainId: () => signer.chainId,
				onChange: (changed) => {
					watching.add(changed);
					return () => watching.delete(changed);
				}
			},
			chain: { id: 1, name: 'Ethereum' },
			describe: (error) => `Said: ${(error as Error).message}`,
			describeStart: (error) => `Could not start: ${(error as Error).message}`,
			waiting: { count: async () => waiting }
		}
	});
});

const step = (id: string, send = vi.fn().mockResolvedValue('0xabc')): Web3FlowStepOptions => ({
	id,
	label: id,
	send
});

function flowOf(
	steps: Web3FlowStepOptions[],
	more: { review?: boolean; onSuccess?: () => void } = {}
) {
	return new Web3Flow({
		label: 'Deposit',
		account: ALICE,
		steps: async () => steps,
		invalidates: [],
		...more
	});
}

describe('Web3Flow', () => {
	it('sends each step in turn, and is done', async () => {
		const approve = step('approve');
		const deposit = step('deposit');
		const onSuccess = vi.fn();
		const flow = flowOf([approve, deposit], { onSuccess });

		expect(await flow.run()).toBe(true);

		expect(approve.send).toHaveBeenCalledTimes(1);
		expect(deposit.send).toHaveBeenCalledTimes(1);
		expect(flow.status).toBe('success');
		expect(flow.steps.map((s) => s.status)).toEqual(['success', 'success']);
		expect(onSuccess).toHaveBeenCalledTimes(1);
	});

	it('is spent, and rejects, when its steps cannot be built', async () => {
		const flow = new Web3Flow({
			label: 'Deposit',
			account: ALICE,
			steps: () => Promise.reject(new Error('no allowance read')),
			invalidates: []
		});

		await expect(flow.build()).rejects.toThrow('no allowance read');

		expect(flow.status).toBe('error');
		expect(flow.spent).toBe(true);
		expect(flow.error).toBe('Could not start: no allowance read');
	});

	it('refuses a step when the wallet is no longer the account it was made for', async () => {
		const deposit = step('deposit');
		const flow = flowOf([deposit]);
		await flow.build();

		signer.account = BOB;
		expect(await flow.run()).toBe(false);

		expect(deposit.send).not.toHaveBeenCalled();
		expect(flow.error).toMatch(/^Said: Account changed/);
		expect(flow.spent).toBe(false);
	});

	it('refuses a step on another chain, in the words of the chain it was told', async () => {
		signer.chainId = 5;
		const deposit = step('deposit');
		const flow = flowOf([deposit]);

		await flow.run();

		expect(deposit.send).not.toHaveBeenCalled();
		expect(flow.error).toBe('Said: Wrong network: switch the wallet to Ethereum to continue.');
	});

	it('takes a failed flow up from the step that failed, and sends no step twice', async () => {
		const approve = step('approve');
		const deposit = step(
			'deposit',
			vi.fn().mockRejectedValueOnce(new Error('rejected')).mockResolvedValue('0xdef')
		);
		const flow = flowOf([approve, deposit]);

		expect(await flow.run()).toBe(false);
		expect(flow.currentStep?.id).toBe('deposit');
		await flow.retry();

		expect(flow.status).toBe('success');
		expect(approve.send).toHaveBeenCalledTimes(1);
		expect(deposit.send).toHaveBeenCalledTimes(2);
	});

	it('waits on its review until it is confirmed', async () => {
		const deposit = step('deposit');
		const flow = flowOf([deposit], { review: true });

		const run = flow.run();
		await vi.waitFor(() => expect(flow.status).toBe('review'));
		expect(deposit.send).not.toHaveBeenCalled();
		flow.confirm();

		expect(await run).toBe(true);
	});

	it('is held while the account has transactions waiting, and sends on confirm', async () => {
		waiting = 2;
		const deposit = step('deposit');
		const flow = flowOf([deposit]);

		const run = flow.run();
		await vi.waitFor(() => expect(flow.status).toBe('held'));
		expect(flow.waiting).toBe(2);
		expect(deposit.send).not.toHaveBeenCalled();
		flow.confirm();

		expect(await run).toBe(true);
	});

	it('stops a held flow when the signer changes, and watches it no longer', async () => {
		waiting = 1;
		const deposit = step('deposit');
		const flow = flowOf([deposit]);
		const run = flow.run();
		await vi.waitFor(() => expect(flow.status).toBe('held'));

		for (const changed of [...watching]) changed();

		expect(await run).toBe(false);
		expect(flow.status).toBe('stopped');
		expect(watching.size).toBe(0);
		expect(deposit.send).not.toHaveBeenCalled();
	});

	it('fails a running flow, with the reason, when the signer changes under it', async () => {
		// The wallet never answers
		const deposit = step('deposit', vi.fn().mockReturnValue(new Promise(() => {})));
		const flow = flowOf([deposit]);

		void flow.run();
		await vi.waitFor(() => expect(deposit.send).toHaveBeenCalled());
		for (const changed of [...watching]) changed();

		expect(flow.status).toBe('error');
		expect(flow.error).toMatch(/^Account or network changed/);
	});

	it('asks the wallet for nothing more once it is stopped', async () => {
		let answer!: (hash: `0x${string}`) => void;
		const approve = step(
			'approve',
			vi.fn().mockReturnValue(new Promise((resolve) => (answer = resolve)))
		);
		const deposit = step('deposit');
		const flow = flowOf([approve, deposit]);

		const run = flow.run();
		await vi.waitFor(() => expect(approve.send).toHaveBeenCalled());
		flow.stop();
		answer('0xabc');

		expect(await run).toBe(false);
		expect(flow.status).toBe('stopped');
		expect(deposit.send).not.toHaveBeenCalled();
	});
});

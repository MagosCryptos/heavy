import { describe, it, expect, vi } from 'vitest';
import { Web3Flow, FlowAction, type FlowStepDefinition } from '#lib/web3state/index.js';

// The runner of flows with nothing of the app behind it: a signer the test
// holds, a chain, and a describer. What it is told is all it knows.

vi.mock('@wagmi/core', () => ({
	waitForTransactionReceipt: vi.fn().mockResolvedValue({ status: 'success', logs: [] }),
	getTransactionReceipt: vi.fn().mockRejectedValue(new Error('receipt not found')),
	getBlockNumber: vi.fn().mockResolvedValue(0n)
}));

const ALICE = '0x00000000000000000000000000000000000a11ce' as const;
const BOB = '0x0000000000000000000000000000000000000b0b' as const;

function runner(signer: { account: `0x${string}` | null; chainId: number }) {
	let changed = () => {};
	const flows = new Web3Flow({
		wagmi: {} as never,
		signer: {
			account: () => signer.account,
			chainId: () => signer.chainId,
			onChange: (callback) => (changed = callback)
		},
		chain: { id: 1, name: 'Ethereum' },
		describe: (error) => `Said: ${(error as Error).message}`
	});
	return { flows, signerChanged: () => changed() };
}

function definition(steps: FlowStepDefinition[]) {
	return { title: 'Deposit', getSteps: async () => steps, getSuccessMessage: () => 'Deposited' };
}

const step = (id: string, execute = vi.fn().mockResolvedValue('0xabc')): FlowStepDefinition => ({
	id,
	label: id,
	execute
});

describe('Web3Flow', () => {
	it('sends each step in turn and reports the flow as its own', async () => {
		const { flows } = runner({ account: ALICE, chainId: 1 });
		const approve = step('approve');
		const deposit = step('deposit');
		const onSuccess = vi.fn();

		const completed = await flows.startFlow({ account: ALICE }, definition([approve, deposit]), {
			onSuccess
		});

		expect(completed).toBe(true);
		expect(approve.execute).toHaveBeenCalledTimes(1);
		expect(deposit.execute).toHaveBeenCalledTimes(1);
		expect(flows.flow?.status).toBe('success');
		expect(flows.flow?.successMessage).toBe('Deposited');
		expect(onSuccess).toHaveBeenCalledTimes(1);
	});

	it('refuses a step when the wallet is no longer the account the request named', async () => {
		const signer = { account: ALICE as `0x${string}` | null, chainId: 1 };
		const { flows } = runner(signer);
		const deposit = step('deposit');

		signer.account = BOB;
		const completed = await flows.startFlow({ account: ALICE }, definition([deposit]));

		expect(completed).toBe(false);
		expect(deposit.execute).not.toHaveBeenCalled();
		expect(flows.flow?.error).toMatch(/^Said: Account changed/);
	});

	it('refuses a step on another chain, in the words of the chain it was told', async () => {
		const { flows } = runner({ account: ALICE, chainId: 5 });
		const deposit = step('deposit');

		await flows.startFlow({ account: ALICE }, definition([deposit]));

		expect(deposit.execute).not.toHaveBeenCalled();
		expect(flows.flow?.error).toBe(
			'Said: Wrong network: switch the wallet to Ethereum to continue.'
		);
	});

	it('holds no flow when it is told of no waiting transactions, and follows no request', async () => {
		const { flows } = runner({ account: ALICE, chainId: 1 });
		await flows.startFlow({ account: ALICE }, definition([step('deposit')]));
		expect(flows.flow?.viaSafe).toBe(false);
		expect(flows.isHeld).toBe(false);
	});

	it('stops a running flow when the signer changes under it', async () => {
		const { flows, signerChanged } = runner({ account: ALICE, chainId: 1 });
		// The wallet never answers
		const deposit = step('deposit', vi.fn().mockReturnValue(new Promise(() => {})));

		void flows.startFlow({ account: ALICE }, definition([deposit]));
		await vi.waitFor(() => expect(deposit.execute).toHaveBeenCalled());
		signerChanged();

		expect(flows.flow?.status).toBe('error');
		expect(flows.flow?.error).toMatch(/^Account or network changed/);
	});
});

describe('FlowAction', () => {
	it('says a failed start with the describer it was made with', async () => {
		const submit = new FlowAction((error) => `Could not start: ${(error as Error).message}`);
		const logged = vi.spyOn(console, 'error').mockImplementation(() => {});

		await submit.run('deposit', () => Promise.reject(new Error('no allowance read')));

		expect(submit.error).toBe('Could not start: no allowance read');
		expect(submit.isSubmitting).toBe(false);
		logged.mockRestore();
	});
});

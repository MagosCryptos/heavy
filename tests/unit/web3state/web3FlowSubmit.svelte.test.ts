import { describe, it, expect, vi } from 'vitest';
import { configure, Web3FlowSubmit } from '#lib/web3state/index.js';

// A form's start of a flow with nothing of the app behind it: how a failed
// start is said is what the layer was told.

const flows = {
	wagmi: {} as never,
	signer: { account: () => null, chainId: () => 1, onChange: () => () => {} },
	chain: { id: 1 },
	describe: (error: unknown) => `Failed: ${(error as Error).message}`,
	messages: {
		wrongNetwork: '',
		disconnected: '',
		accountChanged: '',
		signerChanged: '',
		waitingMined: '',
		minedSince: '',
		termsMoved: (failure: string) => failure
	}
};

describe('Web3FlowSubmit', () => {
	it('says a failed start as the layer was told to say one', async () => {
		configure({
			flows: { ...flows, describeStart: (error) => `Could not start: ${(error as Error).message}` }
		});
		const submit = new Web3FlowSubmit();
		const logged = vi.spyOn(console, 'error').mockImplementation(() => {});

		await submit.run('deposit', () => Promise.reject(new Error('no allowance read')));

		expect(submit.error).toBe('Could not start: no allowance read');
		expect(submit.isSubmitting).toBe(false);
		logged.mockRestore();
	});

	it('says it as a step’s failure when told of no other way', async () => {
		configure({ flows });
		const submit = new Web3FlowSubmit();
		const logged = vi.spyOn(console, 'error').mockImplementation(() => {});

		await submit.run('deposit', () => Promise.reject(new Error('no allowance read')));

		expect(submit.error).toBe('Failed: no allowance read');
		logged.mockRestore();
	});

	it('says the error as it is when the layer was told nothing: it has no words of its own', async () => {
		configure({ flows: null });
		const submit = new Web3FlowSubmit();
		const logged = vi.spyOn(console, 'error').mockImplementation(() => {});

		await submit.run('deposit', () => Promise.reject(new Error('no allowance read')));

		expect(submit.error).toBe('Error: no allowance read');
		logged.mockRestore();
	});

	it('says the error as it is when what words it throws, and the form can be sent again', async () => {
		const broken = new Error('no message on it');
		configure({
			flows: {
				...flows,
				describeStart: () => {
					throw broken;
				}
			}
		});
		const submit = new Web3FlowSubmit();
		const logged = vi.spyOn(console, 'error').mockImplementation(() => {});

		await submit.run('deposit', () => Promise.reject('refused'));

		expect(submit.error).toBe('refused');
		expect(submit.isSubmitting).toBe(false);
		expect(logged.mock.calls.map(([, error]) => error)).toEqual(['refused', broken]);
		logged.mockRestore();
	});

	it('lets only the newest run set what the form shows', async () => {
		configure({ flows });
		const submit = new Web3FlowSubmit();
		let failFirst!: (error: Error) => void;
		const first = submit.run('deposit', () => new Promise((_, reject) => (failFirst = reject)));
		const second = submit.run('deposit', () => new Promise(() => {}));
		const logged = vi.spyOn(console, 'error').mockImplementation(() => {});

		failFirst(new Error('late'));
		await first;

		expect(submit.error).toBeNull();
		expect(submit.isSubmitting).toBe(true);
		void second;
		logged.mockRestore();
	});
});

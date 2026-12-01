import { describe, it, expect, vi } from 'vitest';
import { Web3FlowAction } from '#lib/web3state/index.js';

// A form's submit with nothing of the app behind it: the describer it is
// made with is all it knows of how a failure is said.

describe('Web3FlowAction', () => {
	it('says a failed start with the describer it was made with', async () => {
		const submit = new Web3FlowAction((error) => `Could not start: ${(error as Error).message}`);
		const logged = vi.spyOn(console, 'error').mockImplementation(() => {});

		await submit.run('deposit', () => Promise.reject(new Error('no allowance read')));

		expect(submit.error).toBe('Could not start: no allowance read');
		expect(submit.isSubmitting).toBe(false);
		logged.mockRestore();
	});
});

import { describe, it, expect, vi, beforeEach } from 'vitest';

/**
 * The stake is read by three readers' callers: the governance state object (with the
 * votes), the account page (without) and the unstake and vote flows, which
 * call the readers themselves. Each wrote its own request for
 * `Governance.userStates(account)`; now the call is the key, so within a
 * block they hold one answer, and a flow that has to act on the chain as it
 * is asks anew.
 */

const sent = vi.hoisted(() => ({
	getBlock: async () => ({
		number: 1n,
		hash: '0x0000000000000000000000000000000000000000000000000000000000000001'
	}),
	readContract: vi.fn(),
	readContracts: vi.fn()
}));
// The layer reads through viem's actions: a batch goes out as its `multicall`
vi.mock('viem/actions', async (importOriginal) => ({
	...(await importOriginal<typeof import('viem/actions')>()),
	getBlock: sent.getBlock,
	readContract: sent.readContract,
	multicall: sent.readContracts
}));
vi.mock('#lib/internals/web3/index.js', () => ({
	wagmiConfig: {},
	getProtocolContract: () => ({ abi: [], address: '0x00000000000000000000000000000000000000aa' })
}));

import {
	readGovernanceUserState,
	readUserAllocations,
	readUserStake
} from '#lib/internals/governance/userState.js';
import { chainMoved } from '#lib/web3state/index.js';

const ACCOUNT = '0xAbCdEf0123456789aBcDeF0123456789AbCdEf01';
const INITIATIVE = '0x00000000000000000000000000000000000000c1';

const userStatesCalls = () =>
	sent.readContract.mock.calls.filter(([, call]) => call.functionName === 'userStates').length;

describe('the stake, read by the state object, the account page and the flows', () => {
	beforeEach(() => {
		vi.clearAllMocks();
		sent.readContract.mockResolvedValue([600n, 0n, 300n, 0n]);
		sent.readContracts.mockResolvedValue([{ status: 'success', result: [300n, 0n, 0n, 0n] }]);
	});

	it('asks the chain for the stake once, whichever reader asks', async () => {
		// The state object, about the initiatives listed; the account page, about none
		const [withVotes, alone] = await Promise.all([
			readGovernanceUserState(ACCOUNT, [INITIATIVE]),
			readGovernanceUserState(ACCOUNT, [])
		]);
		// The unstake flow, for the account as its request wrote it
		const forFlow = await readUserStake(ACCOUNT.toLowerCase() as `0x${string}`);

		expect(userStatesCalls()).toBe(1);
		expect(withVotes.stakedLQTY).toBe(900n);
		expect(alone.stakedLQTY).toBe(900n);
		expect(forFlow.stakedLQTY).toBe(900n);
	});

	it('asks for the votes once, for the state object and for the vote flow', async () => {
		const stateObject = await readGovernanceUserState(ACCOUNT, [INITIATIVE]);
		const flow = await readUserAllocations(ACCOUNT, [INITIATIVE]);

		expect(sent.readContracts).toHaveBeenCalledTimes(1);
		expect(flow).toEqual(stateObject.allocations);
	});

	it('asks again for a flow that acts on the chain as it is', async () => {
		await readGovernanceUserState(ACCOUNT, []);
		sent.readContract.mockResolvedValue([100n, 0n, 0n, 0n]);

		// What flowContext does before a flow's steps are built and before each is sent
		chainMoved();
		const forFlow = await readUserStake(ACCOUNT);

		expect(userStatesCalls()).toBe(2);
		expect(forFlow.stakedLQTY).toBe(100n);
	});
});

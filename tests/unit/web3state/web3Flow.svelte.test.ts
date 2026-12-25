import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import {
	BaseError as WagmiError,
	ConnectorAccountNotFoundError,
	ConnectorChainMismatchError,
	ConnectorNotConnectedError,
	writeContract as signAndSend
} from '@wagmi/core';
import { BaseError, ContractFunctionRevertedError, parseAbi } from 'viem';
import {
	getBlockNumber,
	getTransactionReceipt,
	simulateContract,
	waitForTransactionReceipt
} from 'viem/actions';
import {
	configure,
	Web3TermsMovedError,
	Web3Flow,
	type Deferral,
	type Web3FlowSettings,
	type Web3SignerSettings,
	type Web3FlowStepOptions,
	type WriteContract
} from '#lib/web3state/index.js';
import { config } from '#lib/web3state/config.js';
import { onDrop, onInvalidate } from '#lib/web3state/invalidation.js';
import { noteMinedBlock } from '#lib/web3state/mining.js';
import { valueOfWaiting } from '#lib/web3state/waitingTransactions.js';
import { settled } from '../../mocks/settled.js';
import { blockAt } from '../../mocks/blocks.js';
import { testClient } from '../../mocks/testClient.js';

// One flow with nothing of the app behind it: a signer the test holds, a
// chain, a describer, and the block clock's beat by hand. What the layer is
// told (`configure({ flows })`) is all it knows. The same behaviour is tested
// through the app's flow context in tests/integration/flowContext-*.test.ts.

const beats = vi.hoisted(() => new Set<() => void>());
// How many transactions of the account's the node holds, and how many are mined
const chain = vi.hoisted(() => ({
	pending: async () => 0,
	latest: async () => 0
}));

vi.mock('viem/actions', async (importOriginal) => ({
	...(await importOriginal<typeof import('viem/actions')>()),
	waitForTransactionReceipt: vi.fn(),
	getBlock: async () => blockAt(1n),
	getTransactionReceipt: vi.fn(),
	getBlockNumber: vi.fn().mockResolvedValue(1n),
	simulateContract: vi.fn(),
	getCode: vi.fn(),
	getTransaction: vi.fn().mockRejectedValue(new Error('not found')),
	getTransactionCount: (_config: unknown, { blockTag }: { blockTag: string }) =>
		blockTag === 'pending' ? chain.pending() : chain.latest()
}));
vi.mock('@wagmi/core', async (importOriginal) => ({
	// The errors a flow refuses a wallet with are wagmi's own, so the real ones
	...(await importOriginal<typeof import('@wagmi/core')>()),
	writeContract: vi.fn()
}));
vi.mock('#lib/web3state/blockClock.js', () => ({
	everyBlock: (tick: () => void) => {
		beats.add(tick);
		return () => beats.delete(tick);
	},
	// What the test kit empties after each test: this clock keeps no beat
	forgetBeats: () => {}
}));

const ALICE = '0x00000000000000000000000000000000000a11ce' as const;
const BOB = '0x0000000000000000000000000000000000000b0b' as const;
const HASH = `0x${'1'.repeat(64)}` as const;
const OTHER_HASH = `0x${'2'.repeat(64)}` as const;
const REQUEST = `0x${'a'.repeat(64)}` as const;
const LEVER = parseAbi(['function lever()']);

const mined = (status: 'success' | 'reverted' = 'success', hash: `0x${string}` = HASH) => ({
	status,
	logs: [],
	from: ALICE,
	transactionHash: hash
});

/** A promise settled by hand */
function held<T>() {
	let resolve!: (value: T) => void;
	let reject!: (thrown: unknown) => void;
	const promise = new Promise<T>((yes, no) => {
		resolve = yes;
		reject = no;
	});
	return { promise, resolve, reject };
}

const signer = { account: ALICE as `0x${string}` | null, chainId: 1 };
const watching = new Set<() => void>();
const signerChanges = () => [...watching].forEach((changed) => changed());
const aBlockPasses = async () => {
	[...beats].forEach((tick) => tick());
	await settled();
};

// The account has sent ten transactions, and the last `count` of them wait to be mined
const SENT = 10;
function waiting(count: number) {
	chain.pending = async () => SENT;
	chain.latest = async () => SENT - count;
}
function uncounted() {
	chain.pending = () => Promise.reject(new Error('rpc down'));
}

// What a flow refuses a wallet with is wagmi's own error for it, the one
// wagmi's write would throw a moment later: these are their sentences, as
// wagmi makes them, said as the test's `describe` says a failure
const CONNECTOR = { name: 'Test wallet' };
const NOT_CONNECTED = `Said: ${new ConnectorNotConnectedError().shortMessage}`;
const onChain = (wallet: number, flow: number) =>
	`Said: ${new ConnectorChainMismatchError({ connectionChainId: flow, connectorChainId: wallet }).shortMessage}`;
const NOT_THE_ACCOUNT = `Said: ${new ConnectorAccountNotFoundError({ address: ALICE, connector: CONNECTOR as never }).shortMessage}`;
const APP_TURNED = 'Told: the app reads another chain';

// Who signs, as the layer is told beside what the flows share
const SIGNER: Web3SignerSettings = {
	account: () => signer.account,
	chainId: () => signer.chainId,
	onChange: (changed) => {
		watching.add(changed);
		return () => watching.delete(changed);
	}
};

function tell(more: Partial<Web3FlowSettings> = {}, who: Web3SignerSettings = SIGNER) {
	configure({
		// The config holds the wallet's connection, which wagmi's error for
		// another account names the connector of
		wagmi: {
			chains: [],
			getClient: () => testClient,
			state: { current: 'wallet', connections: new Map([['wallet', { connector: CONNECTOR }]]) }
		} as never,
		signer: who,
		flows: {
			// wagmi's own in its one sentence: its message goes on to its version
			describe: (error) =>
				`Said: ${error instanceof WagmiError ? error.shortMessage : error instanceof Error ? error.message : String(error)}`,
			describeStart: (error) => `Could not start: ${(error as Error).message}`,
			// The layer has no sentence of its own: each is one it was told
			messages: {
				appReadsAnotherChain: 'Told: the app reads another chain',
				signerChanged: 'Told: signer changed',
				waitingMined: 'Told: waiting mined',
				minedSince: 'Told: mined since',
				termsMoved: (failure) => `Told: terms moved (${failure})`
			},
			...more
		}
	});
}

// Where the app has failures reported, in place of the console: what was reported there
const { onError } = config;
function reporting() {
	const reported = vi.fn<typeof config.onError>();
	configure({ onError: reported });
	return reported;
}
afterEach(() => configure({ onError }));

beforeEach(() => {
	signer.account = ALICE;
	signer.chainId = 1;
	watching.clear();
	beats.clear();
	waiting(0);
	vi.mocked(waitForTransactionReceipt)
		.mockReset()
		.mockResolvedValue(mined() as never);
	vi.mocked(getTransactionReceipt).mockReset().mockRejectedValue(new Error('receipt not found'));
	tell();
});

const step = (
	id: string,
	send: ReturnType<typeof vi.fn> = vi.fn().mockResolvedValue(HASH),
	more: Partial<Web3FlowStepOptions> = {}
) => ({ id, label: id, send, ...more }) as Web3FlowStepOptions & { send: ReturnType<typeof vi.fn> };

function flowOf(
	steps: Web3FlowStepOptions[],
	more: Partial<ConstructorParameters<typeof Web3Flow>[0]> = {}
) {
	return new Web3Flow({
		label: 'Deposit',
		account: ALICE,
		steps: async () => steps,
		invalidates: [],
		...more
	});
}

/** What a value that names `loans` registers, one that names `earn`, and one that names no tag */
function readers() {
	const loans = vi.fn();
	const earn = vi.fn();
	const any = vi.fn();
	const stops = [
		onInvalidate('loans', loans),
		onInvalidate('earn', earn),
		onInvalidate(undefined, any)
	];
	return { loans, earn, any, stop: () => stops.forEach((stop) => stop()) };
}

describe('Web3Flow: its steps in turn', () => {
	it('sends each step once, in order, and is done', async () => {
		const order: string[] = [];
		const approve = step(
			'approve',
			vi.fn(async () => (order.push('approve'), HASH))
		);
		const deposit = step(
			'deposit',
			vi.fn(async () => (order.push('deposit'), HASH))
		);
		const flow = flowOf([approve, deposit]);

		expect(await flow.run()).toBe(true);

		expect(order).toEqual(['approve', 'deposit']);
		expect(flow.status).toBe('success');
		expect(flow.label).toBe('Deposit');
		expect(flow.steps.map((s) => [s.id, s.status, s.hash])).toEqual([
			['approve', 'success', HASH],
			['deposit', 'success', HASH]
		]);
	});

	// Where each step's transaction was sent, the layer is told once, for all flows
	it('has each step ask the node it was sent through for its transaction', async () => {
		const lookUpSent = vi.fn(async () => null);
		tell({ lookUpSent });
		const flow = flowOf([
			step(
				'approve',
				vi.fn(async () => HASH)
			),
			step(
				'deposit',
				vi.fn(async () => OTHER_HASH)
			)
		]);

		expect(await flow.run()).toBe(true);

		expect(lookUpSent.mock.calls).toEqual([[HASH], [OTHER_HASH]]);
	});

	it('sends no later step once one fails, and says the failure as it was told to', async () => {
		const approve = step('approve', vi.fn().mockRejectedValue(new Error('User rejected')));
		const deposit = step('deposit');
		const flow = flowOf([approve, deposit]);

		expect(await flow.run()).toBe(false);

		expect(deposit.send).not.toHaveBeenCalled();
		expect(flow.status).toBe('error');
		expect(flow.error).toBe('Said: User rejected');
		expect(flow.currentStep?.error).toEqual({ name: 'Error', message: 'Said: User rejected' });
		expect(flow.spent).toBe(false);
	});

	it('names a failure that is no Error "Error"', async () => {
		const flow = flowOf([step('deposit', vi.fn().mockRejectedValue('a string'))]);

		await flow.run();

		expect(flow.currentStep?.error).toEqual({ name: 'Error', message: 'Said: a string' });
	});

	it('fails when a step is mined and reverted, and sends it anew on retry', async () => {
		vi.mocked(waitForTransactionReceipt).mockResolvedValueOnce(mined('reverted') as never);
		const deposit = step('deposit');
		const flow = flowOf([deposit]);

		expect(await flow.run()).toBe(false);
		expect(flow.error).toBe('Said: Transaction: reverted');

		// What it finds of the transaction it sent: mined, reverted
		vi.mocked(getTransactionReceipt).mockResolvedValueOnce(mined('reverted') as never);
		await flow.retry();

		expect(deposit.send).toHaveBeenCalledTimes(2);
		expect(flow.status).toBe('success');
	});

	it('waits again for a step whose receipt it lost track of, and never sends it twice', async () => {
		vi.mocked(waitForTransactionReceipt).mockRejectedValueOnce(new Error('timeout'));
		const approve = step('approve');
		const deposit = step('deposit');
		const flow = flowOf([approve, deposit]);

		expect(await flow.run()).toBe(false);
		expect(flow.currentStep?.id).toBe('approve');
		expect(flow.currentStep?.unmined).toBe(true);
		// It may still be mined: letting go of the flow now loses track of it
		expect(flow.inFlight).toBe(true);

		await flow.retry();

		expect(approve.send).toHaveBeenCalledTimes(1);
		expect(deposit.send).toHaveBeenCalledTimes(1);
		expect(flow.status).toBe('success');
		expect(flow.inFlight).toBe(false);
	});

	it('takes a failed flow up at the step that failed', async () => {
		const approve = step('approve');
		const deposit = step(
			'deposit',
			vi.fn().mockRejectedValueOnce(new Error('rejected')).mockResolvedValue(OTHER_HASH)
		);
		const flow = flowOf([approve, deposit]);
		await flow.run();
		vi.mocked(waitForTransactionReceipt).mockClear();

		await flow.retry();

		expect(flow.status).toBe('success');
		expect(flow.error).toBeUndefined();
		expect(flow.steps[1]!.error).toBeUndefined();
		// The step before is neither sent nor waited for again
		expect(approve.send).toHaveBeenCalledTimes(1);
		expect(vi.mocked(waitForTransactionReceipt).mock.calls.map((call) => call[1].hash)).toEqual([
			OTHER_HASH
		]);
	});

	it('does nothing on retry for a flow that has not failed', async () => {
		const deposit = step('deposit');
		const flow = flowOf([deposit]);
		await flow.run();

		await flow.retry();

		expect(deposit.send).toHaveBeenCalledTimes(1);
		expect(flow.status).toBe('success');
	});

	it('is in flight from the wallet prompt until the transaction is mined', async () => {
		const answer = held<`0x${string}`>();
		const receipt = held<ReturnType<typeof mined>>();
		vi.mocked(waitForTransactionReceipt).mockReturnValueOnce(receipt.promise as never);
		const flow = flowOf([
			step(
				'deposit',
				vi.fn(() => answer.promise)
			)
		]);

		const run = flow.run();
		await vi.waitFor(() => expect(flow.status).toBe('pending'));
		expect(flow.inFlight).toBe(true);
		expect(flow.isMining).toBe(false);

		answer.resolve(HASH);
		await vi.waitFor(() => expect(flow.isMining).toBe(true));
		expect(flow.inFlight).toBe(true);

		receipt.resolve(mined());
		await run;
		expect(flow.inFlight).toBe(false);
		expect(flow.isMining).toBe(false);
	});
});

describe('Web3Flow: being built', () => {
	it('is spent, and rejects, when its steps cannot be built', async () => {
		const flow = flowOf([], { steps: () => Promise.reject(new Error('no allowance read')) });

		await expect(flow.build()).rejects.toThrow('no allowance read');

		expect(flow.status).toBe('error');
		expect(flow.spent).toBe(true);
		expect(flow.error).toBe('Could not start: no allowance read');
		expect(watching.size).toBe(0);
		// Spent: there is nothing a retry could take up
		await flow.retry();
		expect(flow.status).toBe('error');
	});

	it('asks once how the account’s wallet answers, and fails the build when that can’t be read', async () => {
		const deferralFor = vi.fn().mockResolvedValue(undefined);
		tell({ deferralFor });
		const flow = flowOf([step('deposit')]);
		await flow.run();
		expect(deferralFor.mock.calls).toEqual([[ALICE]]);
		expect(flow.deferred).toBe(false);

		tell({ deferralFor: () => Promise.reject(new Error('code not read')) });
		const second = flowOf([step('deposit')]);
		await expect(second.build()).rejects.toThrow('code not read');
		expect(second.spent).toBe(true);
	});

	// The banner says that one waits, by the last count
	it('is held by the last count when a new one cannot be made', async () => {
		waiting(1);
		await valueOfWaiting(() => ALICE).freshValue();
		uncounted();
		const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
		const deposit = step('deposit');
		const flow = flowOf([deposit]);

		void flow.run();
		await vi.waitFor(() => expect(flow.status).toBe('held'));
		logged.mockRestore();

		expect(flow.waiting).toBe(1);
		expect(deposit.send).not.toHaveBeenCalled();
		flow.stop();
	});

	it('holds nothing back when the waiting transactions cannot be counted, and never were', async () => {
		uncounted();
		const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
		const deposit = step('deposit');
		const flow = flowOf([deposit]);

		expect(await flow.run()).toBe(true);

		expect(deposit.send).toHaveBeenCalledTimes(1);
		expect(logged).toHaveBeenCalledTimes(1);
		logged.mockRestore();
	});

	it('takes no steps, and sends nothing, when it is stopped while it is built', async () => {
		const building = held<Web3FlowStepOptions[]>();
		const deposit = step('deposit');
		const flow = flowOf([], { steps: () => building.promise });

		const built = flow.build();
		flow.stop();
		building.resolve([deposit]);
		await built;

		expect(flow.status).toBe('stopped');
		expect(flow.steps).toEqual([]);
		expect(await flow.run()).toBe(false);
		expect(deposit.send).not.toHaveBeenCalled();
	});

	it('cannot be made before the layer is told what every flow shares', () => {
		configure({ flows: null });

		expect(() => flowOf([step('deposit')]).confirm()).not.toThrow();
		return expect(flowOf([step('deposit')]).build()).rejects.toThrow(/configure\(\{ flows \}\)/);
	});
});

describe('Web3Flow: the signer it was made for', () => {
	it('refuses a step when the wallet is another account', async () => {
		const deposit = step('deposit');
		const flow = flowOf([deposit]);
		await flow.build();

		signer.account = BOB;
		expect(await flow.run()).toBe(false);

		expect(deposit.send).not.toHaveBeenCalled();
		expect(flow.error).toBe(NOT_THE_ACCOUNT);
		expect(flow.currentStep?.error?.name).toBe('ConnectorAccountNotFoundError');
		expect(flow.spent).toBe(false);
	});

	it('refuses a step on another chain than the one it was told', async () => {
		signer.chainId = 5;
		const deposit = step('deposit');
		const flow = flowOf([deposit]);

		await flow.run();

		expect(deposit.send).not.toHaveBeenCalled();
		expect(flow.error).toBe(onChain(5, 1));
		expect(flow.currentStep?.error?.name).toBe('ConnectorChainMismatchError');
	});

	// One chain, told once: the one the app reads. Until 2026-12-24 the flow
	// settings named a chain of their own for the signer to be on
	it('holds the signer to the chain the app reads, whichever that is', async () => {
		configure({ chain: { id: () => 5 } });
		try {
			signer.chainId = 5;
			const deposit = step('deposit');
			expect(await flowOf([deposit]).run()).toBe(true);
			expect(deposit.send).toHaveBeenCalledTimes(1);

			signer.chainId = 1;
			const second = step('deposit');
			const refused = flowOf([second]);
			await refused.run();
			expect(second.send).not.toHaveBeenCalled();
			expect(refused.error).toBe(onChain(1, 5));
		} finally {
			configure({ chain: { id: () => 1 } });
		}
	});

	// A step is a call of one deployment. With the app and the wallet both on
	// another chain the write would be pinned there and the wallet would agree
	it('holds every step to the chain its steps were built of, though the app and the wallet turn to another', async () => {
		let reads = 1;
		configure({ chain: { id: () => reads } });
		try {
			const approve = step('approve');
			const deposit = step('deposit');
			const flow = flowOf([approve, deposit], { review: true });
			const running = flow.run();
			await settled();
			expect(flow.status).toBe('review');

			// Turned while it is on its review: nothing is sent
			const turn = (to: number) => {
				reads = to;
				signer.chainId = to;
			};
			turn(5);
			flow.confirm();
			expect(await running).toBe(false);
			expect(approve.send).not.toHaveBeenCalled();
			expect(flow.error).toBe(APP_TURNED);
			expect(flow.spent).toBe(false);

			// Back on its chain the first step goes, and both turn as it is mined
			turn(1);
			vi.mocked(waitForTransactionReceipt).mockImplementationOnce(async () => {
				turn(5);
				return mined() as never;
			});
			await flow.retry();
			expect([approve.send, deposit.send].map((send) => send.mock.calls.length)).toEqual([1, 0]);
			expect(flow.error).toBe(APP_TURNED);

			// Both back: it goes on from the step it refused
			turn(1);
			await flow.retry();
			expect(flow.status).toBe('success');
			expect([approve.send, deposit.send].map((send) => send.mock.calls.length)).toEqual([1, 1]);
		} finally {
			configure({ chain: { id: () => 1 } });
		}
	});

	it('refuses a step where the app alone has turned to another chain', async () => {
		let reads = 1;
		configure({ chain: { id: () => reads } });
		try {
			const deposit = step('deposit');
			const flow = flowOf([deposit], { review: true });
			const running = flow.run();
			await settled();
			reads = 5;
			flow.confirm();

			expect(await running).toBe(false);
			expect(deposit.send).not.toHaveBeenCalled();
			// No wallet's doing, so no error of wagmi's: the layer's own, as it was told to say it
			expect(flow.error).toBe(APP_TURNED);
			expect(flow.currentStep?.error?.name).toBe('Error');
		} finally {
			configure({ chain: { id: () => 1 } });
		}
	});

	// A step may read something before it writes (a permit signed, a price
	// asked): the wallet is held to the flow's chain as the step writes, and
	// the write is the step's own, of that chain. Until 2026-12-24 a step
	// imported a write that went by the chain the app read as it was called:
	// with both turned in the step's wait it was sent there
	it('refuses a step that waits before it writes, where the app and the wallet turn to another chain in its wait', async () => {
		let reads = 1;
		configure({ chain: { id: () => reads } });
		vi.mocked(simulateContract)
			.mockReset()
			.mockResolvedValue({} as never);
		vi.mocked(signAndSend).mockReset().mockResolvedValue(HASH);
		try {
			let waited = held<void>();
			const began = vi.fn();
			const lever = step(
				'lever',
				vi.fn(async (writeContract: WriteContract) => {
					began();
					await waited.promise;
					return writeContract({ address: BOB, abi: LEVER, functionName: 'lever' });
				})
			);
			const flow = flowOf([lever]);
			const running = flow.run();
			await vi.waitFor(() => expect(began).toHaveBeenCalledTimes(1));

			reads = 5;
			signer.chainId = 5;
			waited.resolve();
			expect(await running).toBe(false);
			expect(simulateContract).not.toHaveBeenCalled();
			expect(signAndSend).not.toHaveBeenCalled();
			expect(flow.error).toBe(APP_TURNED);
			expect(flow.spent).toBe(false);

			// Both back: the step is sent, on the flow's chain
			reads = 1;
			signer.chainId = 1;
			waited = held<void>();
			waited.resolve();
			await flow.retry();
			expect(flow.status).toBe('success');
			expect(vi.mocked(signAndSend).mock.calls.map(([, call]) => call.chainId)).toEqual([1]);
		} finally {
			configure({ chain: { id: () => 1 } });
		}
	});

	// The wallet alone: the write is of the flow's chain, which the wallet
	// would refuse in words of its own
	it('refuses such a step where the wallet alone turned in its wait, or is another account by then', async () => {
		vi.mocked(simulateContract)
			.mockReset()
			.mockResolvedValue({} as never);
		vi.mocked(signAndSend).mockReset().mockResolvedValue(HASH);
		for (const [turn, said] of [
			[() => (signer.chainId = 5), onChain(5, 1)],
			[() => (signer.account = BOB), NOT_THE_ACCOUNT]
		] as const) {
			signer.account = ALICE;
			signer.chainId = 1;
			const waited = held<void>();
			const began = vi.fn();
			const lever = step(
				'lever',
				vi.fn(async (writeContract: WriteContract) => {
					began();
					await waited.promise;
					return writeContract({ address: BOB, abi: LEVER, functionName: 'lever' });
				})
			);
			const flow = flowOf([lever]);
			const running = flow.run();
			await vi.waitFor(() => expect(began).toHaveBeenCalledTimes(1));

			turn();
			waited.resolve();
			expect(await running).toBe(false);
			expect(signAndSend).not.toHaveBeenCalled();
			expect(flow.error).toBe(said);
		}
	});

	it('refuses a step once the wallet is disconnected', async () => {
		signer.account = null;
		const deposit = step('deposit');
		const flow = flowOf([deposit]);

		await flow.run();

		expect(deposit.send).not.toHaveBeenCalled();
		expect(flow.error).toBe(NOT_CONNECTED);
		expect(flow.currentStep?.error?.name).toBe('ConnectorNotConnectedError');
	});

	// wagmi's write checks the connection, then its chain, then its account
	// (`getConnectorClient`): the flow refuses in that order, so a wallet
	// wrong in two ways is refused with the error wagmi would throw for it
	it('refuses a wallet wrong in two ways as wagmi’s write would', async () => {
		signer.account = null;
		signer.chainId = 5;
		const disconnected = flowOf([step('deposit')]);
		await disconnected.run();
		expect(disconnected.error).toBe(NOT_CONNECTED);

		signer.account = BOB;
		const elsewhere = flowOf([step('deposit')]);
		await elsewhere.run();
		expect(elsewhere.error).toBe(onChain(5, 1));
	});

	// The connector wagmi's error names is the one the wallet is connected
	// through, which the config that holds its connection says: the signer's
	// own (`signer.wagmi`), not the one the layer reads through
	it('names the connector of the config that holds the wallet’s connection', async () => {
		const held = (name: string | null) =>
			({
				state: {
					current: 'wallet',
					connections: new Map(name ? [['wallet', { connector: { name } }]] : [])
				}
			}) as never;
		tell({}, { ...SIGNER, wagmi: () => held('Wallet stack') });
		signer.account = BOB;
		const flow = flowOf([step('deposit')]);
		await flow.run();
		expect(flow.error).toBe(
			`Said: ${new ConnectorAccountNotFoundError({ address: ALICE, connector: { name: 'Wallet stack' } as never }).shortMessage}`
		);

		// With no connection held there, nothing is connected, as wagmi's write would say
		tell({}, { ...SIGNER, wagmi: () => held(null) });
		const unheld = flowOf([step('deposit')]);
		await unheld.run();
		expect(unheld.error).toBe(NOT_CONNECTED);
	});

	it('sends again for the account it was made for, once the wallet is back on it', async () => {
		const deposit = step('deposit');
		const flow = flowOf([deposit]);
		signer.account = BOB;
		await flow.run();

		signer.account = ALICE;
		await flow.retry();

		expect(deposit.send).toHaveBeenCalledTimes(1);
		expect(flow.status).toBe('success');
	});

	it('fails a running flow at once, with the reason, when the signer changes under it', async () => {
		const answer = held<`0x${string}`>();
		const receipt = held<ReturnType<typeof mined>>();
		vi.mocked(waitForTransactionReceipt).mockReturnValue(receipt.promise as never);
		const deposit = step(
			'deposit',
			vi.fn(() => answer.promise)
		);
		const second = step('second');
		const { loans, stop } = readers();
		const flow = flowOf([deposit, second], { invalidates: ['loans'] });

		const run = flow.run();
		await vi.waitFor(() => expect(deposit.send).toHaveBeenCalled());
		signerChanges();

		expect(flow.status).toBe('error');
		expect(flow.error).toBe('Told: signer changed');
		expect(flow.currentStep?.error?.name).toBe('ContextChanged');
		expect(flow.inFlight).toBe(false);

		// The wallet answers after all: the transaction is on its way, so its
		// hash is kept, the step may still be mined, and nothing more is sent
		answer.resolve(HASH);
		expect(await run).toBe(false);
		expect(flow.currentStep?.hash).toBe(HASH);
		expect(flow.currentStep?.unmined).toBe(true);
		expect(flow.currentStep?.status).toBe('error');
		expect(flow.inFlight).toBe(true);
		expect(flow.status).toBe('error');
		expect(flow.error).toBe('Told: signer changed');

		// Mined with nothing following the flow: the reads follow all the same
		receipt.resolve(mined());
		await vi.waitFor(() => expect(loans).toHaveBeenCalledTimes(1));
		expect(flow.inFlight).toBe(false);
		expect(flow.status).toBe('error');
		expect(second.send).not.toHaveBeenCalled();
		stop();
	});

	it('watches the signer only while it can still send', async () => {
		const prompt = held<void>();
		const deposit = step(
			'deposit',
			vi
				.fn()
				.mockImplementationOnce(async () => {
					await prompt.promise;
					throw new Error('rejected');
				})
				.mockResolvedValue(HASH)
		);
		const flow = flowOf([deposit]);

		const run = flow.run();
		await vi.waitFor(() => expect(deposit.send).toHaveBeenCalled());
		expect(watching.size).toBe(1);
		prompt.resolve();
		await run;
		// Failed: nothing is sent until a retry, which watches again
		expect(flow.status).toBe('error');
		expect(watching.size).toBe(0);

		await flow.retry();
		expect(flow.status).toBe('success');
		expect(watching.size).toBe(0);
	});

	it('asks the wallet once when it is retried under a prompt still open, and keeps watching the signer', async () => {
		const answer = held<`0x${string}`>();
		const receipt = held<ReturnType<typeof mined>>();
		vi.mocked(waitForTransactionReceipt).mockReturnValue(receipt.promise as never);
		const deposit = step('deposit', vi.fn().mockReturnValueOnce(answer.promise));
		const flow = flowOf([deposit]);
		const run = flow.run();
		await vi.waitFor(() => expect(deposit.send).toHaveBeenCalledTimes(1));
		signerChanges();
		expect(watching.size).toBe(0);

		const retry = flow.retry();
		await vi.waitFor(() => expect(flow.currentStep?.status).toBe('pending'));
		expect(watching.size).toBe(1);
		// The first prompt is answered only now: its run is over, and must not
		// end the watch the retry began. A second ask would be a second
		// transaction for the same deposit
		answer.resolve(HASH);
		expect(await run).toBe(false);
		await vi.waitFor(() => expect(flow.isMining).toBe(true));
		expect(watching.size).toBe(1);
		receipt.resolve(mined());
		await retry;

		expect(deposit.send).toHaveBeenCalledTimes(1);
		expect(flow.currentStep?.hash).toBe(HASH);
		expect(flow.status).toBe('success');
		expect(watching.size).toBe(0);
	});

	// A count decides whether the wallet may be asked again, and here it is
	// not. Held behind one of the account's, the flow would have been spent as
	// it landed, though the prompt had sent the deposit meanwhile
	it('counts nothing and is held behind nothing when it is retried under a prompt still open', async () => {
		const answer = held<`0x${string}`>();
		const deposit = step('deposit', vi.fn().mockReturnValueOnce(answer.promise));
		const flow = flowOf([deposit]);
		void flow.run();
		await vi.waitFor(() => expect(deposit.send).toHaveBeenCalledTimes(1));
		signerChanges();
		const counted = vi.fn(async () => SENT + 1);
		chain.pending = counted;

		const retry = flow.retry();
		await settled();
		expect(flow.status).toBe('pending');
		expect(counted).not.toHaveBeenCalled();

		answer.resolve(HASH);
		await retry;
		expect(deposit.send).toHaveBeenCalledTimes(1);
		expect(flow.status).toBe('success');
	});
});

describe('Web3Flow: a summary to confirm first', () => {
	it('waits on its review, sends nothing, until it is confirmed', async () => {
		const deposit = step('deposit');
		const flow = flowOf([deposit], { review: true });

		const run = flow.run();
		await vi.waitFor(() => expect(flow.status).toBe('review'));
		expect(deposit.send).not.toHaveBeenCalled();
		flow.confirm();

		expect(await run).toBe(true);
		expect(deposit.send).toHaveBeenCalledTimes(1);
	});

	it('sends nothing when it is stopped on its review', async () => {
		const deposit = step('deposit');
		const flow = flowOf([deposit], { review: true });
		const run = flow.run();
		await vi.waitFor(() => expect(flow.status).toBe('review'));

		flow.stop();

		expect(await run).toBe(false);
		expect(flow.status).toBe('stopped');
		flow.confirm();
		expect(deposit.send).not.toHaveBeenCalled();
	});

	it('stops while it is being built when the signer changes: its steps would be the account before’s', async () => {
		const built = held<Web3FlowStepOptions[]>();
		const deposit = step('deposit');
		const flow = flowOf([], { review: true, steps: () => built.promise });
		const run = flow.run();
		await vi.waitFor(() => expect(flow.status).toBe('building'));

		signerChanges();
		expect(flow.status).toBe('stopped');
		expect(watching.size).toBe(0);
		built.resolve([deposit]);

		expect(await run).toBe(false);
		expect(flow.status).toBe('stopped');
		flow.confirm();
		expect(deposit.send).not.toHaveBeenCalled();
	});

	it('stops on its review when the signer changes: the summary was the account before’s', async () => {
		const deposit = step('deposit');
		const flow = flowOf([deposit], { review: true });
		const run = flow.run();
		await vi.waitFor(() => expect(flow.status).toBe('review'));

		signerChanges();

		expect(await run).toBe(false);
		expect(flow.status).toBe('stopped');
		expect(watching.size).toBe(0);
	});
});

describe('Web3Flow: held behind the account’s waiting transactions', () => {
	async function heldFlow(steps: Web3FlowStepOptions[], more: { review?: boolean } = {}) {
		const flow = flowOf(steps, more);
		const run = flow.run();
		await vi.waitFor(() => expect(flow.status).toBe('held'));
		return { flow, run };
	}

	it('is held, with their count, and sends on confirm', async () => {
		waiting(2);
		const deposit = step('deposit');
		const { flow, run } = await heldFlow([deposit]);

		expect(flow.waiting).toBe(2);
		expect(deposit.send).not.toHaveBeenCalled();
		flow.confirm();

		expect(await run).toBe(true);
		// Sent anyway: the count is no longer watched
		expect(beats.size).toBe(0);
	});

	it('goes on to its review once sent anyway, and sends on that confirm', async () => {
		waiting(1);
		const deposit = step('deposit');
		const { flow, run } = await heldFlow([deposit], { review: true });

		flow.confirm();
		await vi.waitFor(() => expect(flow.status).toBe('review'));
		expect(deposit.send).not.toHaveBeenCalled();
		flow.confirm();

		expect(await run).toBe(true);
	});

	it('counts again once a block, and shows the latest count', async () => {
		waiting(3);
		const { flow } = await heldFlow([step('deposit')]);

		waiting(2);
		await aBlockPasses();

		expect(flow.status).toBe('held');
		expect(flow.waiting).toBe(2);
	});

	it('ends spent once they have landed, and has everything read again', async () => {
		waiting(1);
		const deposit = step('deposit');
		const reads = readers();
		const { flow, run } = await heldFlow([deposit]);

		waiting(0);
		await aBlockPasses();

		expect(await run).toBe(false);
		expect(flow.status).toBe('error');
		expect(flow.spent).toBe(true);
		expect(flow.error).toBe('Told: waiting mined');
		// Nothing says what they changed: what names a tag is read again too
		expect(reads.any).toHaveBeenCalledTimes(1);
		expect(reads.loans).toHaveBeenCalledTimes(1);
		expect(beats.size).toBe(0);
		expect(watching.size).toBe(0);
		flow.confirm();
		await flow.retry();
		expect(deposit.send).not.toHaveBeenCalled();
		reads.stop();
	});

	it('keeps holding when a recount fails', async () => {
		waiting(1);
		const { flow } = await heldFlow([step('deposit')]);

		uncounted();
		const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
		await aBlockPasses();
		logged.mockRestore();

		expect(flow.status).toBe('held');
		expect(flow.waiting).toBe(1);
	});

	it('lets a recount that lands after it was sent anyway change nothing', async () => {
		waiting(1);
		const answer = held<`0x${string}`>();
		const { flow } = await heldFlow([
			step(
				'deposit',
				vi.fn(() => answer.promise)
			)
		]);
		const recount = held<number>();
		chain.latest = () => recount.promise;
		[...beats].forEach((tick) => tick());

		flow.confirm();
		await vi.waitFor(() => expect(flow.status).toBe('pending'));
		recount.resolve(SENT);
		await settled();

		expect(flow.status).toBe('pending');
		expect(flow.spent).toBe(false);
	});

	it('sends nothing, and counts no more, once it is stopped while held', async () => {
		waiting(1);
		const deposit = step('deposit');
		const { flow, run } = await heldFlow([deposit]);

		flow.stop();

		expect(await run).toBe(false);
		expect(flow.status).toBe('stopped');
		expect(beats.size).toBe(0);
		expect(deposit.send).not.toHaveBeenCalled();
	});

	// The banner's count, or the one read after a transaction of the app's: the
	// flow said it was held behind 0 until its own next count (2026-12-20)
	it('ends spent as another count sees them land, before its own next one', async () => {
		waiting(1);
		const { flow, run } = await heldFlow([step('deposit')]);

		waiting(0);
		await valueOfWaiting(() => ALICE).freshValue();

		expect(await run).toBe(false);
		expect(flow.error).toBe('Told: waiting mined');
		expect(flow.waiting).toBeUndefined();
	});

	// Its own count said one waits, and no later one sees that one land again: a
	// flow that began to listen once it was held would be held for good
	it('ends spent when they landed while its steps were being built', async () => {
		waiting(1);
		const steps = held<Web3FlowStepOptions[]>();
		const deposit = step('deposit');
		const flow = flowOf([], { steps: () => steps.promise });
		const run = flow.run();
		await settled();

		waiting(0);
		await valueOfWaiting(() => ALICE).freshValue();
		steps.resolve([deposit]);

		expect(await run).toBe(false);
		expect(flow.error).toBe('Told: waiting mined');
		expect(deposit.send).not.toHaveBeenCalled();
	});

	// Whatever the flow was built from is older than the first that landed, but
	// it would still queue behind the other
	it('stays held while one sent since waits, though those before it landed', async () => {
		waiting(1);
		const { flow } = await heldFlow([step('deposit')]);

		chain.pending = async () => SENT + 1;
		chain.latest = async () => SENT;
		await aBlockPasses();

		expect(flow.status).toBe('held');
		expect(flow.waiting).toBe(1);
	});

	it('says how many it is held behind only while it is held', async () => {
		waiting(1);
		const { flow } = await heldFlow([step('deposit')]);
		expect(flow.waiting).toBe(1);

		flow.stop();

		expect(flow.waiting).toBeUndefined();
	});
});

// A wallet's answer can be lost (the request expires on the page's side, its
// channel drops) and the transaction sent all the same: asked again, both go
// through. So a retry that would ask again counts the account's first
describe('Web3Flow: retried after its wallet gave no answer', () => {
	/** How many transactions the chain says the account has sent, and how many of them are mined */
	function chainHas(sent: number, minedOfThem: number) {
		chain.pending = async () => sent;
		chain.latest = async () => minedOfThem;
	}

	/** A flow whose wallet was asked for `deposit` and gave no answer; asked again, it answers */
	async function unanswered(before: Web3FlowStepOptions[] = []) {
		const deposit = step(
			'deposit',
			vi.fn().mockRejectedValueOnce(new Error('Request expired')).mockResolvedValue(OTHER_HASH)
		);
		const flow = flowOf([...before, deposit]);
		expect(await flow.run()).toBe(false);
		expect(flow.spent).toBe(false);
		return { flow, deposit };
	}

	// The one waiting may be this very step
	it('is held while one of the account’s waits, and asks the wallet again only when sent anyway', async () => {
		const { flow, deposit } = await unanswered();
		chainHas(SENT + 1, SENT);

		const retried = flow.retry();
		await vi.waitFor(() => expect(flow.status).toBe('held'));

		expect(flow.waiting).toBe(1);
		expect(flow.error).toBeUndefined();
		expect(deposit.send).toHaveBeenCalledTimes(1);

		flow.confirm();
		await retried;

		expect(deposit.send).toHaveBeenCalledTimes(2);
		expect(flow.status).toBe('success');
	});

	it('ends spent, asking the wallet no more, as those it is held behind land', async () => {
		const { flow, deposit } = await unanswered();
		chainHas(SENT + 1, SENT);
		const retried = flow.retry();
		await vi.waitFor(() => expect(flow.status).toBe('held'));

		chainHas(SENT + 1, SENT + 1);
		await aBlockPasses();
		await retried;

		expect(flow.status).toBe('error');
		expect(flow.spent).toBe(true);
		expect(flow.error).toBe('Told: waiting mined');
		expect(deposit.send).toHaveBeenCalledTimes(1);
		expect(beats.size).toBe(0);
		expect(watching.size).toBe(0);
	});

	// Sent by the wallet after all and mined before the retry: nothing waits
	// any more, and nothing but the count says it was ever sent
	it('is spent, as it was told to say, when the chain has mined one it never saw sent', async () => {
		const { flow, deposit } = await unanswered();
		const reads = readers();
		chainHas(SENT + 1, SENT + 1);

		await flow.retry();

		expect(flow.status).toBe('error');
		expect(flow.spent).toBe(true);
		expect(flow.error).toBe('Told: mined since');
		expect(deposit.send).toHaveBeenCalledTimes(1);
		expect(watching.size).toBe(0);
		// It says to check what the page shows: nothing says what that one
		// changed, so what names a tag was read again too
		expect(reads.any).toHaveBeenCalledTimes(1);
		expect(reads.loans).toHaveBeenCalledTimes(1);
		// Spent: neither a retry nor a confirm asks the wallet
		flow.confirm();
		await flow.retry();
		expect(deposit.send).toHaveBeenCalledTimes(1);
		reads.stop();
	});

	it('asks again after an earlier step of its own was mined: that one it saw sent', async () => {
		const approve = step('approve');
		const { flow, deposit } = await unanswered([approve]);
		chainHas(SENT + 1, SENT + 1);

		await flow.retry();

		expect(flow.status).toBe('success');
		expect(deposit.send).toHaveBeenCalledTimes(2);
		expect(approve.send).toHaveBeenCalledTimes(1);
	});

	it('is spent when one more than its own earlier step was mined', async () => {
		const { flow, deposit } = await unanswered([step('approve')]);
		chainHas(SENT + 2, SENT + 2);

		await flow.retry();

		expect(flow.error).toBe('Told: mined since');
		expect(deposit.send).toHaveBeenCalledTimes(1);
	});

	// Sent anyway behind two: those it knew sent, whenever they are mined
	it('asks again after those it was sent anyway behind have been mined', async () => {
		chainHas(SENT + 1, SENT);
		const deposit = step(
			'deposit',
			vi.fn().mockRejectedValueOnce(new Error('Request expired')).mockResolvedValue(OTHER_HASH)
		);
		const flow = flowOf([deposit]);
		const run = flow.run();
		await vi.waitFor(() => expect(flow.status).toBe('held'));
		// One more is sent while it is held
		chainHas(SENT + 2, SENT);
		await aBlockPasses();
		expect(flow.waiting).toBe(2);
		flow.confirm();
		expect(await run).toBe(false);
		chainHas(SENT + 2, SENT + 2);

		await flow.retry();

		expect(flow.status).toBe('success');
		expect(deposit.send).toHaveBeenCalledTimes(2);
	});

	it('asks again after those a retry was sent anyway behind have been mined', async () => {
		const deposit = step(
			'deposit',
			vi
				.fn()
				.mockRejectedValueOnce(new Error('Request expired'))
				.mockRejectedValueOnce(new Error('Request expired'))
				.mockResolvedValue(OTHER_HASH)
		);
		const flow = flowOf([deposit]);
		expect(await flow.run()).toBe(false);
		chainHas(SENT + 1, SENT);
		const retried = flow.retry();
		await vi.waitFor(() => expect(flow.status).toBe('held'));
		flow.confirm();
		await retried;
		// Asked again, the wallet gave no answer again
		expect(flow.status).toBe('error');
		expect(flow.spent).toBe(false);
		chainHas(SENT + 1, SENT + 1);

		await flow.retry();

		expect(flow.status).toBe('success');
		expect(deposit.send).toHaveBeenCalledTimes(3);
	});

	// Its own approval waited and landed before the retry: the hold is behind
	// what waits now, and that earlier landing does not end it
	it('stays held behind one that waits, though an earlier step of its own had waited and landed', async () => {
		const receipt = held<ReturnType<typeof mined>>();
		vi.mocked(waitForTransactionReceipt).mockReturnValueOnce(receipt.promise as never);
		const approve = step('approve');
		const { promise: failed, resolve: fail } = held<void>();
		const deposit = step(
			'deposit',
			vi.fn(async () => {
				fail();
				throw new Error('Request expired');
			})
		);
		const flow = flowOf([approve, deposit]);
		void flow.run();
		await vi.waitFor(() => expect(approve.send).toHaveBeenCalled());
		// The approval waits, as another count sees, and lands
		chainHas(SENT + 1, SENT);
		await valueOfWaiting(() => ALICE).freshValue();
		chainHas(SENT + 1, SENT + 1);
		await valueOfWaiting(() => ALICE).freshValue();
		receipt.resolve(mined());
		await failed;
		await vi.waitFor(() => expect(flow.status).toBe('error'));
		// One sent elsewhere waits
		chainHas(SENT + 2, SENT + 1);

		void flow.retry();
		await vi.waitFor(() => expect(flow.status).toBe('held'));
		await settled();

		expect(flow.status).toBe('held');
		expect(flow.waiting).toBe(1);
	});

	// Nothing was known of the account's transactions as it was built, so
	// nothing says one was mined since: an unknown count holds nothing back
	it('asks again when the account’s transactions could not be counted as it was built', async () => {
		uncounted();
		const { flow, deposit } = await unanswered();
		chainHas(SENT + 1, SENT + 1);

		await flow.retry();

		expect(flow.status).toBe('success');
		expect(deposit.send).toHaveBeenCalledTimes(2);
	});

	// A step whose transaction is known is waited for, never asked for again:
	// nothing is counted for it, and its own transaction holds it behind nothing
	it('waits for a step it knows sent, with no hold, though that one still waits', async () => {
		vi.mocked(waitForTransactionReceipt).mockRejectedValueOnce(new Error('timeout'));
		const deposit = step('deposit');
		const flow = flowOf([deposit]);
		expect(await flow.run()).toBe(false);
		chainHas(SENT + 1, SENT);

		void flow.retry();

		await vi.waitFor(() => expect(flow.status).toBe('success'));
		expect(deposit.send).toHaveBeenCalledTimes(1);
	});

	it('is refused as any step is, with nothing counted, when the wallet is on another account', async () => {
		const { flow, deposit } = await unanswered();
		signer.account = BOB;
		const counted = vi.fn(async () => SENT + 1);
		chain.pending = counted;

		void flow.retry();

		await vi.waitFor(() => expect(flow.error).toBe(NOT_THE_ACCOUNT));
		expect(flow.spent).toBe(false);
		expect(counted).not.toHaveBeenCalled();
		expect(deposit.send).toHaveBeenCalledTimes(1);
	});

	// The signer changed before the wallet was asked, while the reads were
	// waited for, and that wait ends while the retry counts: the run before is
	// over, and must neither say the flow failed nor end the watch the retry began
	it('is the only run from its count on, though the one before it ends meanwhile', async () => {
		const { number: blockNumber, hash: blockHash } = blockAt(1n);
		noteMinedBlock(1, { blockNumber, blockHash });
		const head = held<bigint>();
		vi.mocked(getBlockNumber).mockReturnValueOnce(head.promise);
		const deposit = step('deposit');
		const flow = flowOf([deposit]);
		const run = flow.run();
		await vi.waitFor(() => expect(flow.currentStep?.status).toBe('pending'));
		signerChanges();
		const count = held<number>();
		chain.pending = () => count.promise;

		const retried = flow.retry();
		head.resolve(blockNumber);
		expect(await run).toBe(false);
		await settled();

		expect(flow.status).toBe('building');
		expect(flow.error).toBeUndefined();
		expect(watching.size).toBe(1);

		count.resolve(SENT);
		await retried;
		// Asked by the retry alone
		expect(deposit.send).toHaveBeenCalledTimes(1);
		expect(flow.status).toBe('success');
	});

	it('asks the wallet nothing once it is stopped while it counts', async () => {
		const { flow, deposit } = await unanswered();
		const count = held<number>();
		chain.pending = () => count.promise;

		const retried = flow.retry();
		expect(flow.status).toBe('building');
		flow.stop();
		count.resolve(SENT);
		await retried;

		expect(flow.status).toBe('stopped');
		expect(deposit.send).toHaveBeenCalledTimes(1);
	});
});

// What the app tells the layer is run in the middle of the flow's own work: a
// flow whose failure could not be worded once stood at its step for good,
// with the wallet's refusal nowhere to be seen
describe('Web3Flow: what the app told the layer throws', () => {
	const bug = new Error('a bug of the app');
	const throws = () => {
		throw bug;
	};

	it('has failed with the error as it is, when what words a failure does', async () => {
		const reported = reporting();
		tell({ describe: throws });
		const flow = flowOf([step('deposit', vi.fn().mockRejectedValue('refused'))]);

		expect(await flow.run()).toBe(false);

		expect(flow.status).toBe('error');
		expect(flow.error).toBe('refused');
		expect(flow.steps[0]!.error?.message).toBe('refused');
		expect(reported.mock.calls.map(([, error]) => error)).toEqual([bug]);
	});

	it('could not be started, with the error as it is, when what words that does', async () => {
		reporting();
		tell({ describeStart: throws });
		const unread = new Error('no allowance read');
		const flow = flowOf([], { steps: () => Promise.reject(unread) });

		await expect(flow.build()).rejects.toBe(unread);

		expect(flow.status).toBe('error');
		expect(flow.error).toBe('Error: no allowance read');
		expect(watching.size).toBe(0);
	});

	it('is spent, and drops its terms, when what words terms that moved does', async () => {
		reporting();
		const { messages } = config.flows!;
		tell({ messages: { ...messages, termsMoved: throws } });
		const dropped = vi.fn();
		const stop = onDrop('quotes', dropped);
		const lever = step('lever', vi.fn().mockRejectedValue(new Web3TermsMovedError('too few')), {
			drops: ['quotes']
		});
		const flow = flowOf([lever]);

		expect(await flow.run()).toBe(false);

		expect(flow.spent).toBe(true);
		expect(flow.error).toBe('Said: too few');
		expect(dropped).toHaveBeenCalledTimes(1);
		stop();
	});

	it('succeeds, and fails for another signer, when the end of its watch on the wallet does', async () => {
		reporting();
		tell(
			{},
			{
				...SIGNER,
				onChange: (changed) => {
					SIGNER.onChange(changed);
					return throws;
				}
			}
		);
		const onSuccess = vi.fn();
		const done = flowOf([step('deposit')], { onSuccess });
		expect(await done.run()).toBe(true);
		expect(onSuccess).toHaveBeenCalledTimes(1);

		watching.clear();
		const answer = held<typeof HASH>();
		const cut = flowOf([
			step(
				'deposit',
				vi.fn(() => answer.promise)
			)
		]);
		const run = cut.run();
		await vi.waitFor(() => expect(cut.steps[0]?.status).toBe('pending'));
		signerChanges();

		expect(cut.status).toBe('error');
		expect(cut.error).toBe('Told: signer changed');
		answer.resolve(HASH);
		await run;
	});
});

describe('Web3Flow: what follows its success', () => {
	it('runs the callback once, when the flow succeeds through a retry too', async () => {
		const onSuccess = vi.fn();
		const deposit = step(
			'deposit',
			vi.fn().mockRejectedValueOnce(new Error('rejected')).mockResolvedValue(HASH)
		);
		const flow = flowOf([deposit], { onSuccess });

		await flow.run();
		expect(onSuccess).not.toHaveBeenCalled();
		await flow.retry();

		expect(onSuccess).toHaveBeenCalledTimes(1);
	});

	it('hands the callback a promise that settles once the reads that followed have', async () => {
		const read = held<void>();
		const stop = onInvalidate(undefined, () => read.promise);
		let settled = false;
		const flow = flowOf([step('deposit')], {
			onSuccess: (refreshed) => void refreshed.then(() => (settled = true))
		});

		await flow.run();
		await Promise.resolve();
		expect(settled).toBe(false);
		read.resolve();
		await vi.waitFor(() => expect(settled).toBe(true));
		stop();
	});

	it('stays done when the callback throws, or rejects, which is reported where the app said to', async () => {
		const reported = reporting();
		const gone = new Error('form gone');
		const thrown = flowOf([step('deposit')], {
			onSuccess: () => {
				throw gone;
			}
		});
		const rejected = flowOf([step('deposit')], { onSuccess: () => Promise.reject(gone) });

		expect(await thrown.run()).toBe(true);
		expect(await rejected.run()).toBe(true);
		expect(thrown.status).toBe('success');
		expect(reported.mock.calls.map(([, error]) => error)).toEqual([gone, gone]);
	});

	it('never runs the callback for a flow stopped before its transaction was mined', async () => {
		const receipt = held<ReturnType<typeof mined>>();
		vi.mocked(waitForTransactionReceipt).mockReturnValueOnce(receipt.promise as never);
		const onSuccess = vi.fn();
		const reads = readers();
		const flow = flowOf([step('deposit')], { onSuccess, invalidates: ['loans'] });

		const run = flow.run();
		await vi.waitFor(() => expect(flow.isMining).toBe(true));
		flow.stop();
		receipt.resolve(mined());

		expect(await run).toBe(false);
		expect(flow.status).toBe('stopped');
		expect(onSuccess).not.toHaveBeenCalled();
		// It was mined all the same: what it changed is read again
		expect(reads.loans).toHaveBeenCalledTimes(1);
		reads.stop();
	});
});

describe('Web3Flow: the reads that follow each step', () => {
	it('has what the flow names read again as each step is mined, unless the step names its own', async () => {
		const reads = readers();
		const approve = step('approve', undefined, { invalidates: [] });
		const deposit = step('deposit');
		const receipt = held<ReturnType<typeof mined>>();
		vi.mocked(waitForTransactionReceipt)
			.mockResolvedValueOnce(mined() as never)
			.mockReturnValueOnce(receipt.promise as never);
		const flow = flowOf([approve, deposit], { invalidates: ['loans'] });

		const run = flow.run();
		await vi.waitFor(() => expect(deposit.send).toHaveBeenCalled());
		// The approval names nothing: only what names no tag was read again
		expect(reads.any).toHaveBeenCalledTimes(1);
		expect(reads.loans).not.toHaveBeenCalled();

		receipt.resolve(mined());
		await run;
		expect(reads.any).toHaveBeenCalledTimes(2);
		expect(reads.loans).toHaveBeenCalledTimes(1);
		expect(reads.earn).not.toHaveBeenCalled();
		reads.stop();
	});

	it('has only what names no tag read again after a step that reverted', async () => {
		const reads = readers();
		vi.mocked(waitForTransactionReceipt).mockResolvedValueOnce(mined('reverted') as never);
		const flow = flowOf([step('deposit')], { invalidates: ['loans'] });

		await flow.run();

		expect(reads.any).toHaveBeenCalledTimes(1);
		expect(reads.loans).not.toHaveBeenCalled();
		reads.stop();
	});
});

describe('Web3Flow: terms that no longer hold', () => {
	const revert = () =>
		new BaseError('simulation reverted', {
			cause: new ContractFunctionRevertedError({
				abi: [],
				functionName: 'lever',
				message: 'Too little received'
			})
		});
	// Sends as a step does, so the layer's own simulation is the one that reverts
	const sends = () =>
		vi.fn((writeContract: WriteContract) =>
			writeContract({ address: BOB, abi: LEVER, functionName: 'lever' })
		);

	beforeEach(() => {
		vi.mocked(simulateContract).mockReset().mockRejectedValue(revert());
		vi.mocked(signAndSend).mockReset().mockResolvedValue(HASH);
	});

	it('is spent when a step finds its terms have moved, and drops what holds them', async () => {
		const dropped = vi.fn();
		const stop = onDrop('quotes', dropped);
		const lever = step(
			'lever',
			vi.fn().mockRejectedValue(new Web3TermsMovedError('The price moved.')),
			{
				drops: ['quotes']
			}
		);
		const flow = flowOf([lever]);

		expect(await flow.run()).toBe(false);

		expect(flow.spent).toBe(true);
		expect(flow.error).toBe('Told: terms moved (Said: The price moved.)');
		expect(dropped).toHaveBeenCalledTimes(1);
		await flow.retry();
		expect(lever.send).toHaveBeenCalledTimes(1);
		stop();
	});

	it('is spent when a step that names terms reverts in its simulation', async () => {
		const dropped = vi.fn();
		const stop = onDrop('quotes', dropped);
		const lever = step('lever', sends(), {
			drops: ['quotes']
		});
		const flow = flowOf([lever]);

		await flow.run();

		expect(flow.spent).toBe(true);
		expect(dropped).toHaveBeenCalledTimes(1);
		stop();
	});

	it('can be retried when that step failed for another reason', async () => {
		const dropped = vi.fn();
		const stop = onDrop('quotes', dropped);
		vi.mocked(simulateContract).mockResolvedValue({} as never);
		vi.mocked(signAndSend).mockRejectedValueOnce(new Error('User rejected'));
		const lever = step('lever', sends(), { drops: ['quotes'] });
		const flow = flowOf([lever]);

		await flow.run();
		expect(flow.spent).toBe(false);
		expect(dropped).not.toHaveBeenCalled();
		await flow.retry();

		expect(flow.status).toBe('success');
		stop();
	});

	it('can be retried when a step that names no terms reverts in its simulation', async () => {
		const deposit = step('deposit', sends());
		const flow = flowOf([deposit]);

		await flow.run();

		expect(flow.spent).toBe(false);
		expect(flow.error).toContain('Said: simulation reverted');
	});
});

describe('Web3Flow: an account whose wallet answers with a request', () => {
	/** A multisig, as the layer sees one: a request it carries out later */
	function deferral(more: Partial<Deferral> = {}): Deferral {
		return { resolve: vi.fn().mockResolvedValue(HASH), judge: () => null, ...more };
	}

	it('is queued, and not in flight, until the request is carried out, then mining', async () => {
		const carriedOut = held<`0x${string}`>();
		const receipt = held<ReturnType<typeof mined>>();
		vi.mocked(waitForTransactionReceipt).mockReturnValueOnce(receipt.promise as never);
		tell({ deferralFor: async () => deferral({ resolve: () => carriedOut.promise }) });
		const flow = flowOf([step('deposit', vi.fn().mockResolvedValue(REQUEST))]);

		const run = flow.run();
		await vi.waitFor(() => expect(flow.isQueued).toBe(true));
		expect(flow.deferred).toBe(true);
		expect(flow.currentStep?.requestId).toBe(REQUEST);
		expect(flow.currentStep?.hash).toBeUndefined();
		// Whoever was handed the request keeps it: nothing is lost by letting go
		expect(flow.inFlight).toBe(false);
		expect(flow.isMining).toBe(false);

		carriedOut.resolve(HASH);
		await vi.waitFor(() => expect(flow.isMining).toBe(true));
		expect(flow.isQueued).toBe(false);
		expect(flow.currentStep?.hash).toBe(HASH);

		receipt.resolve(mined());
		expect(await run).toBe(true);
	});

	it('ends the wait for the request when it is stopped', async () => {
		let signal: AbortSignal | undefined;
		const resolve = vi.fn((_id: `0x${string}`, given: AbortSignal) => {
			signal = given;
			return new Promise<`0x${string}`>(() => {});
		});
		tell({ deferralFor: async () => deferral({ resolve }) });
		const flow = flowOf([step('deposit', vi.fn().mockResolvedValue(REQUEST))]);

		const run = flow.run();
		await vi.waitFor(() => expect(flow.isQueued).toBe(true));
		flow.stop();

		expect(signal?.aborted).toBe(true);
		expect(flow.status).toBe('stopped');
		void run;
	});

	it('resolves a request again on retry, and never hands it over twice', async () => {
		const resolve = vi
			.fn()
			.mockRejectedValueOnce(new Error('service unreachable'))
			.mockResolvedValue(HASH);
		tell({ deferralFor: async () => deferral({ resolve }) });
		const deposit = step('deposit', vi.fn().mockResolvedValue(REQUEST));
		const flow = flowOf([deposit]);

		expect(await flow.run()).toBe(false);
		expect(flow.currentStep?.requestId).toBe(REQUEST);
		// The request stands: nothing is lost by letting go
		expect(flow.inFlight).toBe(false);
		await flow.retry();

		expect(flow.status).toBe('success');
		expect(deposit.send).toHaveBeenCalledTimes(1);
		expect(resolve).toHaveBeenCalledTimes(2);
	});

	// The request is known handed over: it is resolved again, never asked for
	// again, so nothing is counted for it
	it('resolves a request again with no hold, though one of the account’s waits', async () => {
		const resolve = vi
			.fn()
			.mockRejectedValueOnce(new Error('service unreachable'))
			.mockResolvedValue(HASH);
		tell({ deferralFor: async () => deferral({ resolve }) });
		const deposit = step('deposit', vi.fn().mockResolvedValue(REQUEST));
		const flow = flowOf([deposit]);
		expect(await flow.run()).toBe(false);
		// One sent since waits
		chain.pending = async () => SENT + 1;
		chain.latest = async () => SENT;

		void flow.retry();

		await vi.waitFor(() => expect(flow.status).toBe('success'));
		expect(deposit.send).toHaveBeenCalledTimes(1);
		expect(await valueOfWaiting(() => ALICE).freshValue()).toBe(1);
	});

	it('fails a step whose receipt did not carry the request out, in the words it is given', async () => {
		const judge = vi.fn().mockReturnValueOnce({ message: 'Not this request.', spent: false });
		tell({ deferralFor: async () => deferral({ judge }) });
		const deposit = step('deposit', vi.fn().mockResolvedValue(REQUEST));
		const flow = flowOf([deposit]);

		expect(await flow.run()).toBe(false);

		expect(flow.error).toBe('Said: Not this request.');
		// The request stands, the transaction was not its: resolved again, not sent
		expect(flow.currentStep?.hash).toBeUndefined();
		expect(flow.currentStep?.requestId).toBe(REQUEST);
		judge.mockReturnValue(null);
		await flow.retry();
		expect(flow.status).toBe('success');
		expect(deposit.send).toHaveBeenCalledTimes(1);
	});
});

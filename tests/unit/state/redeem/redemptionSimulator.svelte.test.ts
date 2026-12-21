import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { flushSync } from 'svelte';
import { showModel } from '../../../mocks/show.svelte.js';
import type { BranchId } from '#lib/types/index.js';
import { invalidate } from '#lib/web3state/invalidation.js';
import { BLOCK_TIME_MS } from '#lib/utils/timing.js';

/**
 * The redemption simulation the redeem page shows. The page is tested through
 * the DOM; these pin the rules for which result may land: a slow one that
 * outlives a refresh tick still counts, one taken before a transaction landed
 * is replaced, and one for inputs that have since changed is dropped.
 */

const E18 = 10n ** 18n;

const simulateRedemption = vi.hoisted(() => vi.fn());
const fetchRedeemableTroves = vi.hoisted(() => vi.fn());
vi.mock('#lib/internals/redemption/truncate.js', () => ({ simulateRedemption }));
vi.mock('#lib/internals/redemption/redeemableTroves.js', () => ({ fetchRedeemableTroves }));

const { RedemptionSimulator, valueOfRedeemableTroves } =
	await import('#lib/state/redeem/redemptionSimulator.svelte.js');

const simulation = (feePct: bigint) => ({ truncatedBold: 1n, feePct, collRedeemed: [2n] });

/** A simulation the test settles by hand */
function deferred() {
	let resolve!: (value: ReturnType<typeof simulation>) => void;
	let reject!: (error: Error) => void;
	const promise = new Promise<ReturnType<typeof simulation>>((res, rej) => {
		resolve = res;
		reject = rej;
	});
	return { promise, resolve, reject };
}

const inputs = $state({
	amount: 0n,
	iterations: 25,
	branch: undefined as BranchId | undefined
});

afterEach(() => {
	vi.useRealTimers();
});

const DEBOUNCE_MS = 300;
const wait = (ms = DEBOUNCE_MS) => vi.advanceTimersByTimeAsync(ms);
// The simulation and the troves are read again once a block while they are shown
const nextBlock = () => vi.advanceTimersByTimeAsync(BLOCK_TIME_MS);

function createSimulator() {
	return showModel(
		() =>
			new RedemptionSimulator({
				amount: () => inputs.amount,
				iterations: () => inputs.iterations
			}),
		(simulator) => simulator.quote
	);
}

beforeEach(() => {
	vi.useFakeTimers();
	vi.clearAllMocks();
	inputs.amount = 0n;
	inputs.iterations = 25;
	inputs.branch = undefined;
	simulateRedemption.mockResolvedValue(simulation(5n));
});

describe('RedemptionSimulator', () => {
	it('has nothing to simulate for an amount of 0', async () => {
		const simulator = createSimulator();
		await wait();

		expect(simulator.quote).toBe(null);
		expect(simulator.state).toBe('idle');
		expect(simulateRedemption).not.toHaveBeenCalled();
	});

	it('waits for typing to stop, then keeps the simulation with the inputs it was taken for', async () => {
		inputs.amount = 100n * E18;
		inputs.iterations = 12;
		const simulator = createSimulator();

		expect(simulator.state).toBe('loading');
		await wait(DEBOUNCE_MS - 50);
		expect(simulateRedemption).not.toHaveBeenCalled();

		await wait(100);
		expect(simulateRedemption).toHaveBeenCalledWith(100n * E18, 12);
		expect(simulator.state).toBe('idle');
		expect(simulator.quote).toEqual({
			amount: 100n * E18,
			iterations: 12,
			simulation: simulation(5n)
		});
	});

	// Its fee and floors are what the redemption is sent with: the ones an
	// amount had some minutes ago are not shown, or sent, when it is typed again
	it('shows nothing for an amount typed again until it is simulated again', async () => {
		inputs.amount = 100n * E18;
		const simulator = createSimulator();
		await wait();
		inputs.amount = 200n * E18;
		await wait();
		expect(simulator.quote?.amount).toBe(200n * E18);

		simulateRedemption.mockResolvedValue(simulation(9n));
		inputs.amount = 100n * E18;
		flushSync();
		expect(simulator.quote).toBe(null);
		expect(simulator.state).toBe('loading');

		await wait();
		expect(simulator.quote?.simulation).toEqual(simulation(9n));
	});

	it('takes the simulation again once a block, saying nothing of it while the last one shows', async () => {
		inputs.amount = 100n * E18;
		const simulator = createSimulator();
		await wait();
		expect(simulateRedemption).toHaveBeenCalledTimes(1);
		simulateRedemption.mockReturnValueOnce(deferred().promise);

		await nextBlock();

		expect(simulateRedemption).toHaveBeenCalledTimes(2);
		expect(simulator.state).toBe('idle');
	});

	it('still takes a slow result that outlived a refresh tick, while its inputs match', async () => {
		inputs.amount = 100n * E18;
		const slow = deferred();
		simulateRedemption.mockReturnValueOnce(slow.promise).mockResolvedValue(simulation(9n));
		const simulator = createSimulator();
		await wait();

		await nextBlock();
		// The tick joined it
		expect(simulateRedemption).toHaveBeenCalledTimes(1);

		slow.resolve(simulation(7n));
		await wait(0);

		expect(simulator.quote?.simulation).toEqual(simulation(7n));
	});

	// A redemption landed while it ran: its fee and floors are from before
	it('replaces a result taken before a transaction landed, landing before or after the new one', async () => {
		inputs.amount = 100n * E18;
		const older = deferred();
		const newer = deferred();
		simulateRedemption.mockReturnValueOnce(older.promise).mockReturnValueOnce(newer.promise);
		const simulator = createSimulator();
		await wait();

		// The simulation is made again at once, and that one is still on its way
		void invalidate(['branches']);
		await nextBlock();

		older.resolve(simulation(7n));
		await wait(0);
		expect(simulator.quote).toBe(null);
		newer.resolve(simulation(8n));
		await wait(0);

		expect(simulator.quote?.simulation).toEqual(simulation(8n));
	});

	it('drops a result for an amount that has since changed', async () => {
		inputs.amount = 100n * E18;
		const first = deferred();
		simulateRedemption.mockReturnValueOnce(first.promise);
		const simulator = createSimulator();
		await wait();

		inputs.amount = 200n * E18;
		flushSync();
		first.resolve(simulation(7n));
		await wait(0);

		expect(simulator.quote).toBe(null);
		expect(simulator.state).toBe('loading');
	});

	it('drops a result for an iteration limit that has since changed', async () => {
		inputs.amount = 100n * E18;
		const first = deferred();
		simulateRedemption.mockReturnValueOnce(first.promise);
		const simulator = createSimulator();
		await wait();

		inputs.iterations = 10;
		flushSync();
		first.resolve(simulation(7n));
		await wait(0);

		expect(simulator.quote).toBe(null);
	});

	// The page disables a redemption on 'error': the simulation is its slippage
	// protection, so a fee and floors that a refresh couldn't confirm must go
	it('drops the quote when a refresh tick’s simulation fails', async () => {
		const error = vi.spyOn(console, 'error').mockImplementation(() => {});
		inputs.amount = 100n * E18;
		const simulator = createSimulator();
		await wait();
		expect(simulator.quote?.simulation).toEqual(simulation(5n));

		simulateRedemption.mockRejectedValueOnce(new Error('rpc'));
		await nextBlock();

		expect(simulator.quote).toBe(null);
		expect(simulator.state).toBe('error');
		error.mockRestore();
	});

	// Until the next tick's simulation lands, the fee and floors the last one
	// couldn't confirm stay gone: Redeem would otherwise turn on with them. The
	// page's alert stays too: it went and came back at every block
	it('keeps the quote dropped, and says it failed, while the next tick simulates again', async () => {
		const error = vi.spyOn(console, 'error').mockImplementation(() => {});
		inputs.amount = 100n * E18;
		const simulator = createSimulator();
		await wait();
		simulateRedemption.mockRejectedValueOnce(new Error('rpc'));
		await nextBlock();
		expect(simulator.quote).toBe(null);
		const next = deferred();
		simulateRedemption.mockReturnValueOnce(next.promise);

		await nextBlock();
		expect(simulateRedemption).toHaveBeenCalledTimes(3);
		expect(simulator.state).toBe('error');
		expect(simulator.quote).toBe(null);

		next.resolve(simulation(6n));
		await wait(0);
		expect(simulator.quote?.simulation).toEqual(simulation(6n));
		error.mockRestore();
	});

	it('reports a failed simulation, but not one that a newer simulation has replaced', async () => {
		const error = vi.spyOn(console, 'error').mockImplementation(() => {});
		inputs.amount = 100n * E18;
		const older = deferred();
		const newer = deferred();
		simulateRedemption.mockReturnValueOnce(older.promise).mockReturnValueOnce(newer.promise);
		const simulator = createSimulator();
		await wait();

		void invalidate(['branches']);
		await nextBlock();

		older.reject(new Error('rpc'));
		await wait(0);
		expect(simulator.state).toBe('loading');

		newer.reject(new Error('rpc'));
		await wait(0);
		expect(simulator.state).toBe('error');
		expect(simulator.quote).toBe(null);
		error.mockRestore();
	});
});

describe('valueOfRedeemableTroves', () => {
	let troves: ReturnType<typeof valueOfRedeemableTroves>;

	beforeEach(() => {
		fetchRedeemableTroves.mockResolvedValue([{ troveId: 1n }]);
	});

	function create() {
		troves = showModel(
			() => valueOfRedeemableTroves(() => inputs.branch),
			(shown) => shown.current
		);
	}

	it('reads nothing while no branch is chosen', async () => {
		create();
		await wait(0);

		expect(fetchRedeemableTroves).not.toHaveBeenCalled();
		expect(troves.current).toBe(null);
	});

	it('reads them again after a transaction changes the branches', async () => {
		inputs.branch = 2;
		create();
		await wait(0);
		fetchRedeemableTroves.mockClear();

		invalidate(['branches']);
		await wait(0);

		expect(fetchRedeemableTroves).toHaveBeenCalledWith(2);
	});

	it("reads the chosen branch's troves", async () => {
		inputs.branch = 2;
		create();
		await wait(0);

		expect(fetchRedeemableTroves).toHaveBeenCalledWith(2);
		expect(troves.current).toEqual([{ troveId: 1n }]);
	});
});

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { flushSync } from 'svelte';
import { invalidate, Web3Derived, Web3Value } from '#lib/web3state/index.js';
import { config } from '#lib/web3state/config.js';
import { emptyCache, show } from '#lib/web3state/testing.svelte.js';

// The block time the layer was told (tests/setup.ts)
const { blockTimeMs: BLOCK_TIME_MS } = config;

const REFUSED = /read in a \$derived no effect owns/;

describe('Web3Derived', () => {
	let stops: (() => void)[] = [];
	const tick = (ms = 0) => vi.advanceTimersByTimeAsync(ms);

	beforeEach(() => {
		vi.useFakeTimers();
	});

	afterEach(async () => {
		stops.splice(0).forEach((stop) => stop());
		// The last effect's leaving is counted a microtask later
		await tick();
		emptyCache();
		vi.useRealTimers();
	});

	// A figure the chain holds, read as a state object's value is: once a block
	// while shown and after any transaction. Each is made from a reader of its
	// own, so no two tests share one
	function onChain(label: string, held: number) {
		const chain = { held };
		const read = vi.fn((_account: string) => Promise.resolve(chain.held));
		const value = new Web3Value<number>({ label, read, of: () => ['0xabc'] });
		return { chain, read, value };
	}

	/** A page shows `read` from now on, until the stop this returns */
	function shown(read: () => unknown) {
		const stop = show(read);
		stops.push(stop);
		return stop;
	}

	/** A page reads `read` in an effect, which throws as it runs */
	function shownRefused(read: () => unknown) {
		const stop = $effect.root(() => {
			$effect(() => void read());
		});
		try {
			expect(() => flushSync()).toThrow(REFUSED);
		} finally {
			stop();
		}
	}

	describe('shown by a page', () => {
		it('shows the value it was made from, and is worked out from what the read brings', async () => {
			const debt = onChain('read debt', 100);
			const doubled = new Web3Derived([debt.value], (held) => (held === null ? null : held * 2));

			shown(() => doubled.current);
			expect(doubled.current).toBeNull();
			await tick();

			expect(debt.read).toHaveBeenCalledTimes(1);
			expect(doubled.current).toBe(200);
		});

		// Nothing else shows the value: the figure a state object's $derived
		// stood still on
		it('keeps its value read once a block, and after a transaction', async () => {
			const debt = onChain('read debt', 100);
			const doubled = new Web3Derived([debt.value], (held) => (held ?? 0) * 2);
			shown(() => doubled.current);
			await tick();

			debt.chain.held = 250;
			await tick(BLOCK_TIME_MS);
			expect(doubled.current).toBe(500);

			debt.chain.held = 400;
			invalidate();
			await tick();
			expect(doubled.current).toBe(800);
			expect(debt.read).toHaveBeenCalledTimes(3);
		});

		it('shows what a page before left held, and has it read again', async () => {
			const debt = onChain('read debt', 100);
			const doubled = new Web3Derived([debt.value], (held) => (held ?? 0) * 2);
			const leave = shown(() => debt.value.current);
			await tick();
			leave();
			await tick();

			debt.chain.held = 250;
			shown(() => doubled.current);
			expect(doubled.current).toBe(200);
			await tick(BLOCK_TIME_MS);

			expect(doubled.current).toBe(500);
		});

		it('goes on having its value read once another page that showed the value has gone', async () => {
			const debt = onChain('read debt', 100);
			const doubled = new Web3Derived([debt.value], (held) => (held ?? 0) * 2);
			const leave = shown(() => debt.value.current);
			shown(() => doubled.current);
			await tick();

			leave();
			await tick();
			debt.chain.held = 400;
			invalidate();
			await tick();

			expect(doubled.current).toBe(800);
		});

		it('has its value read no more once the page is gone', async () => {
			const debt = onChain('read debt', 100);
			const doubled = new Web3Derived([debt.value], (held) => (held ?? 0) * 2);
			const leave = shown(() => doubled.current);
			await tick();

			leave();
			await tick(BLOCK_TIME_MS * 5);
			invalidate();
			await tick();

			expect(debt.read).toHaveBeenCalledTimes(1);
			expect(vi.getTimerCount()).toBe(0);
		});

		it('is worked out once for all that read it, and again only when a value brings something else', async () => {
			const debt = onChain('read debt', 100);
			const work = vi.fn((held: number | null) => [held]);
			const listed = new Web3Derived([debt.value], work);
			shown(() => listed.current);
			shown(() => listed.current);
			await tick();
			const first = listed.current;
			const worked = work.mock.calls.length;

			// A block that brings the same
			await tick(BLOCK_TIME_MS);
			expect(debt.read).toHaveBeenCalledTimes(2);
			expect(listed.current).toBe(first);
			expect(work).toHaveBeenCalledTimes(worked);

			debt.chain.held = 250;
			await tick(BLOCK_TIME_MS);
			expect(listed.current).toEqual([250]);
			expect(work).toHaveBeenCalledTimes(worked + 1);
		});
	});

	describe('made from several', () => {
		it('is handed what each value holds, in the order it was made from them, and shows them all', async () => {
			const debt = onChain('read debt', 100);
			const price = onChain('read price', 3);
			const worth = new Web3Derived([debt.value, price.value], (owed, each) => ({ owed, each }));

			shown(() => worth.current);
			await tick();

			expect(worth.current).toEqual({ owed: 100, each: 3 });
			expect(debt.read).toHaveBeenCalledTimes(1);
			expect(price.read).toHaveBeenCalledTimes(1);
		});

		it('made from another Web3Derived, shows the values that one was made from', async () => {
			const debt = onChain('read debt', 100);
			const doubled = new Web3Derived([debt.value], (held) => (held ?? 0) * 2);
			const labelled = new Web3Derived([doubled], (twice) => `${twice} BOLD`);
			shown(() => labelled.current);
			await tick();
			expect(labelled.current).toBe('200 BOLD');

			debt.chain.held = 250;
			await tick(BLOCK_TIME_MS);

			expect(labelled.current).toBe('500 BOLD');
			expect(debt.read).toHaveBeenCalledTimes(2);
		});

		it('may read the other fields of a value it was made from, one it has through another Web3Derived too', async () => {
			const debt = onChain('read debt', 100);
			const doubled = new Web3Derived([debt.value], (held) => (held ?? 0) * 2);
			const dated = new Web3Derived([doubled], (twice) => ({
				twice,
				read: debt.value.updatedAt !== null && !debt.value.loading && debt.value.error === null
			}));

			shown(() => dated.current);
			expect(dated.current).toEqual({ twice: 0, read: false });
			await tick();

			expect(dated.current).toEqual({ twice: 200, read: true });
		});

		it('follows whatever else is reactive that it reads', async () => {
			const debt = onChain('read debt', 100);
			const factor = $state({ by: 2 });
			const scaled = new Web3Derived([debt.value], (held) => (held ?? 0) * factor.by);
			shown(() => scaled.current);
			await tick();

			factor.by = 5;
			flushSync();

			expect(scaled.current).toBe(500);
			expect(debt.read).toHaveBeenCalledTimes(1);
		});
	});

	describe('what it refuses', () => {
		// It shows what it was made from, and nothing else: a value its work
		// read besides would be shown by nobody
		it('refuses to read a value it was not made from', async () => {
			const debt = onChain('read debt', 100);
			const price = onChain('read price', 3);
			const worth = new Web3Derived(
				[debt.value],
				(owed) => (owed ?? 0) * (price.value.current ?? 0)
			);

			shownRefused(() => worth.current);
			expect(() => worth.current).toThrow(
				'Failed to read price: read in a $derived no effect owns'
			);
			await tick();

			expect(price.read).not.toHaveBeenCalled();
		});

		it('refuses a $derived no effect owns that its work reads a value through, though it was made from the value', async () => {
			const debt = onChain('read debt', 100);
			class StateObject {
				figure = $derived(debt.value.current);
			}
			const fields = new StateObject();
			const doubled = new Web3Derived([debt.value], () => (fields.figure ?? 0) * 2);

			shownRefused(() => doubled.current);
		});
	});

	describe('read by what shows nothing', () => {
		it('gives an event handler the figure from what is held, and has nothing read', async () => {
			const debt = onChain('read debt', 100);
			const doubled = new Web3Derived([debt.value], (held) => (held === null ? null : held * 2));

			expect(doubled.current).toBeNull();
			await tick();
			expect(debt.read).not.toHaveBeenCalled();

			const leave = shown(() => doubled.current);
			await tick();
			leave();
			await tick();

			expect(doubled.current).toBe(200);
			await tick(BLOCK_TIME_MS * 5);
			expect(debt.read).toHaveBeenCalledTimes(1);
			expect(vi.getTimerCount()).toBe(0);
		});

		it('shows its values to a page that shows another value whose `of` reads it, which is read with the figure', async () => {
			const debt = onChain('read debt', 100);
			const doubled = new Web3Derived([debt.value], (held) => (held === null ? null : held * 2));
			const readFee = vi.fn((owed: number) => Promise.resolve(owed / 100));
			const fee = new Web3Value<number>({
				label: 'read fee',
				read: readFee,
				of: () => (doubled.current === null ? null : [doubled.current])
			});

			shown(() => fee.current);
			await tick();
			expect(debt.read).toHaveBeenCalledTimes(1);
			expect(readFee).toHaveBeenLastCalledWith(200);
			expect(fee.current).toBe(2);

			debt.chain.held = 250;
			await tick(BLOCK_TIME_MS);
			await tick();

			expect(readFee).toHaveBeenLastCalledWith(500);
			expect(fee.current).toBe(5);
		});
	});

	it('made by a component, is shown as a $derived of the component is, until the component goes', async () => {
		const debt = onChain('read debt', 100);
		let doubled!: Web3Derived<number, [Web3Value<number, [string]>]>;
		const unmount = $effect.root(() => {
			doubled = new Web3Derived([debt.value], (held) => (held ?? 0) * 2);
			$effect(() => void doubled.current);
		});
		flushSync();
		await tick();
		expect(doubled.current).toBe(200);

		unmount();
		await tick(BLOCK_TIME_MS * 5);

		expect(debt.read).toHaveBeenCalledTimes(1);
	});
});

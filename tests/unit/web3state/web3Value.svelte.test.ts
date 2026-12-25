import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { flushSync, mount, unmount, untrack } from 'svelte';
import { everyBlock, invalidate, Web3Value, type ReaderContext } from '#lib/web3state/index.js';
import { shareCalls } from '#lib/web3state/calls.js';
import type { Web3ValueOptions } from '#lib/web3state/web3Value.svelte.js';
import { config, blockTimeOf } from '#lib/web3state/config.js';
import { emptyCache, show } from '#lib/web3state/testing.svelte.js';
import ShownInMarkup from './ShownInMarkup.svelte';

// The timings the layer was told (tests/setup.ts)
const BLOCK_TIME_MS = blockTimeOf(1);
const { retryDelay } = config;

// Read by nothing but the test: with no period, and after no transaction.
// Each value below is made from a reader of its own, so no two tests share one
const alone = { every: Infinity, invalidatedBy: [] } as const;

describe('Web3Value', () => {
	let errorSpy: ReturnType<typeof vi.spyOn>;
	let stops: (() => void)[] = [];
	const tick = (ms = 0) => vi.advanceTimersByTimeAsync(ms);

	beforeEach(() => {
		vi.useFakeTimers();
		errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
	});

	afterEach(async () => {
		stops.splice(0).forEach((stop) => stop());
		// The last effect's leaving is counted a microtask later
		await tick();
		emptyCache();
		errorSpy.mockRestore();
		vi.useRealTimers();
	});

	// The input is a $state `of` reads, as a state object's reads the wallet
	function create<T>(
		read: (input: number) => Promise<T>,
		options: Partial<Web3ValueOptions<T>> = {},
		initial: number | null = 1
	) {
		const input = $state({ value: initial });
		const value = new Web3Value<T>({
			label: 'read test value',
			read: (n: number) => read(n),
			of: () => (input.value === null ? null : [input.value]),
			...alone,
			...options
		});
		return {
			value,
			set(next: number | null) {
				input.value = next;
				flushSync();
			},
			/** A page shows it from now on, until the stop this returns */
			shown() {
				const stop = show(() => value.current);
				stops.push(stop);
				return stop;
			}
		};
	}

	describe('shown', () => {
		it('reads nothing until something shows it', async () => {
			const read = vi.fn(() => Promise.resolve(1));
			const { value } = create(read);

			expect(value.current).toBeNull();
			await tick();

			expect(read).not.toHaveBeenCalled();
		});

		it('reads as it comes to be shown, and holds what the read brings', async () => {
			const read = vi.fn((n: number) => Promise.resolve(n * 10));
			const { value, shown } = create(read);

			shown();
			expect(value.loading).toBe(true);
			await tick();

			expect(read).toHaveBeenCalledTimes(1);
			expect(value.current).toBe(10);
			expect(value.loading).toBe(false);
			expect(value.updatedAt).toBeInstanceOf(Date);
		});

		it.each(['loading', 'reading', 'error', 'updatedAt'] as const)(
			'is shown by a page that reads only its %s',
			async (field) => {
				const read = vi.fn(() => Promise.resolve(1));
				const { value } = create(read);

				stops.push(show(() => value[field]));
				await tick();

				expect(read).toHaveBeenCalledTimes(1);
			}
		);

		describe('read through a $derived', () => {
			// As a state object would keep a figure worked out from a value: a
			// $derived no effect owns, which Svelte works out the same way for a
			// page's effect and for an event handler. A value read in one would be
			// shown by nobody: the layer's Web3Derived is what works a figure out there
			function stateObject<T>(
				value: Web3Value<T>,
				field: 'current' | 'loading' | 'reading' | 'error' | 'updatedAt' = 'current'
			) {
				class StateObject {
					figure = $derived(value[field]);
				}
				return new StateObject();
			}
			const REFUSED = /Failed to read test value: read in a \$derived no effect owns/;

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

			it('is shown by a page that reads a $derived a component made', async () => {
				const read = vi.fn(() => Promise.resolve(7));
				const { value } = create(read, { every: 1000 });
				let doubled!: () => number;
				const unmount = $effect.root(() => {
					const made = $derived((value.current ?? 0) * 2);
					doubled = () => made;
					$effect(() => void made);
				});
				flushSync();
				await tick();
				expect(read).toHaveBeenCalledTimes(1);
				expect(doubled()).toBe(14);

				unmount();
				await tick(5000);
				expect(read).toHaveBeenCalledTimes(1);
			});

			it.each(['current', 'loading', 'reading', 'error', 'updatedAt'] as const)(
				"refuses a page that reads its %s through a $derived no effect owns, a state object's field",
				async (field) => {
					const read = vi.fn(() => Promise.resolve(7));
					const { value } = create(read);
					const fields = stateObject(value, field);

					shownRefused(() => fields.figure);
					await tick();

					expect(read).not.toHaveBeenCalled();
				}
			);

			// The page showed the figure another page had read, and nothing read
			// it again: a debt that stood through a repayment
			it('refuses that page though a value is held, which it would show through every block and transaction after', async () => {
				const read = vi.fn(() => Promise.resolve(7));
				const { value, shown } = create(read, { every: undefined, invalidatedBy: undefined });
				const stop = shown();
				await tick();
				stop();
				await tick();
				expect(untrack(() => value.current)).toBe(7);
				const fields = stateObject(value);

				shownRefused(() => fields.figure);
			});

			// The figure was current for as long as the other page stayed, so a
			// test that mounted both passed, and it stood still once the other left
			it('refuses that page though another shows the value meanwhile, which would keep the figure current until it left', async () => {
				const read = vi.fn(() => Promise.resolve(7));
				const { value, shown } = create(read);
				shown();
				await tick();
				const fields = stateObject(value);

				shownRefused(() => fields.figure);
			});

			it('refuses an event handler that reads it through such a $derived', async () => {
				const read = vi.fn(() => Promise.resolve(7));
				const { value } = create(read);
				const fields = stateObject(value);

				expect(() => fields.figure).toThrow(REFUSED);
			});

			// The other value's key is worked out in a $derived of the layer's
			// own, where a value is read for whoever shows the other: one that
			// runs inside it is still a stranger's
			it("refuses another value's `of` that reads it through such a $derived, also when the other was read by nothing first", async () => {
				const read = vi.fn(() => Promise.resolve(7));
				const { value } = create(read);
				const fields = stateObject(value);
				const other = new Web3Value<number>({
					label: 'read the other',
					read: (n: number) => Promise.resolve(n),
					of: () => (fields.figure === null ? null : [fields.figure]),
					...alone
				});

				expect(() => other.current).toThrow(REFUSED);
				shownRefused(() => other.current);
			});

			// What reads it there is leaving: no effect can be made, and none is needed
			it("is read for nobody by a component's $derived first read in an effect's teardown, which fails nothing", async () => {
				const read = vi.fn(() => Promise.resolve(7));
				const { value } = create(read);
				let left: number | null | undefined;
				const stop = $effect.root(() => {
					const made = $derived(value.current);
					$effect(() => () => void (left = made));
				});
				flushSync();

				expect(() => stop()).not.toThrow();
				await tick();

				expect(left).toBeNull();
				expect(read).not.toHaveBeenCalled();
			});

			it("is shown again by a component's $derived that comes back on screen", async () => {
				const read = vi.fn(() => Promise.resolve(1));
				const { value } = create(read);
				const on = $state({ screen: true });
				stops.push(
					$effect.root(() => {
						const made = $derived(value.current);
						$effect(() => {
							if (on.screen) void made;
						});
					})
				);
				flushSync();
				await tick();

				on.screen = false;
				flushSync();
				await tick();
				on.screen = true;
				flushSync();
				await tick();

				expect(read).toHaveBeenCalledTimes(2);
			});
		});

		// A page open before the wallet connects: the state object's value names no
		// key, and the markup that shows it is the first to run when one comes.
		// It was never read then (the key was followed from a root that Svelte
		// cut loose as the markup ran again)
		it('is read for a key that comes after none, when markup alone shows it', async () => {
			const read = vi.fn((n: number) => Promise.resolve(n * 10));
			const { value, set } = create(read, {}, null);
			const stateObject = {
				get figure() {
					return value.current;
				}
			};
			const target = document.createElement('div');
			const page = mount(ShownInMarkup, { target, props: { stateObject } });
			stops.push(() => void unmount(page));
			flushSync();
			await tick();
			expect(read).not.toHaveBeenCalled();

			set(1);
			await tick();
			flushSync();

			expect(read).toHaveBeenCalledTimes(1);
			expect(target.textContent).toBe('10');
		});

		it('is not shown by an effect that reads it untracked', async () => {
			const read = vi.fn(() => Promise.resolve(1));
			const { value } = create(read);

			stops.push(show(() => untrack(() => value.current)));
			await tick();

			expect(read).not.toHaveBeenCalled();
		});

		it('is read once for two pages that show it at once, and until the last of them is gone', async () => {
			const read = vi.fn(() => Promise.resolve(1));
			const { shown } = create(read, { every: 1000 });
			const first = shown();
			shown();
			await tick();
			expect(read).toHaveBeenCalledTimes(1);

			first();
			await tick(1000);

			expect(read).toHaveBeenCalledTimes(2);
		});

		it('reads again each time it comes to be shown, when it has no period', async () => {
			const read = vi.fn(() => Promise.resolve(1));
			const { shown } = create(read);
			const stop = shown();
			await tick();

			stop();
			await tick();
			shown();
			await tick();

			expect(read).toHaveBeenCalledTimes(2);
		});

		it('reads nothing, and holds nothing, while its `of` returns nothing', async () => {
			const read = vi.fn(() => Promise.resolve(1));
			const { value, shown, set } = create(read, {}, null);
			shown();
			await tick();
			expect(read).not.toHaveBeenCalled();
			expect(value.current).toBeNull();

			set(4);
			await tick();

			expect(read).toHaveBeenCalledTimes(1);
			expect(value.current).toBe(1);
		});
	});

	// A component's $derived shows a value through effects made as it is
	// worked out, which run a flush later when nothing but a handler reads it
	it("stays shown through a component's $derived that a read outside any effect works out again", async () => {
		const read = vi.fn(() => Promise.resolve(5));
		let page!: { readonly figure: string };
		stops.push(
			$effect.root(() => {
				const value = new Web3Value<number>({
					label: 'read test value',
					read,
					of: () => [],
					forgetUnshown: true,
					...alone
				});
				const figure = $derived(value.loading ? 'loading' : `${value.current}`);
				page = {
					get figure() {
						return figure;
					}
				};
			})
		);

		expect(page.figure).toBe('loading');
		await tick();
		expect(page.figure).toBe('5');
		await tick();

		expect(page.figure).toBe('5');
		expect(read).toHaveBeenCalledTimes(1);
	});

	// The effect that holds a key and reads it runs after the one that looks:
	// what the first look finds must not be what a value with nothing to read
	// shows (not loading, no value, no error)
	describe('loading, to the first that looks', () => {
		// What a page's effect works out of the value, at each run
		function looks<T>(value: Web3Value<T>) {
			const seen: string[] = [];
			stops.push(
				$effect.root(() => {
					$effect(() => {
						seen.push(value.loading ? 'loading' : `${value.current}`);
					});
				})
			);
			flushSync();
			return seen;
		}

		it('is loading from the first look at a value about to be read', async () => {
			const { value } = create(() => Promise.resolve(5));

			const seen = looks(value);
			await tick();

			expect(seen[0]).toBe('loading');
			expect(seen.at(-1)).toBe('5');
			expect(seen).not.toContain('null');
		});

		it('is loading from the first look after its arguments change', async () => {
			const { value, set } = create((n) => Promise.resolve(n * 5));
			const seen = looks(value);
			await tick();
			seen.length = 0;

			set(2);
			await tick();

			expect(seen[0]).toBe('loading');
			expect(seen.at(-1)).toBe('10');
			expect(seen).not.toContain('null');
		});

		it('is loading for a handler that asks as it changes the arguments of a value shown', async () => {
			const input = $state({ value: 1 });
			const value = new Web3Value<number>({
				label: 'read test value',
				read: (n: number) => Promise.resolve(n * 5),
				of: () => [input.value],
				...alone
			});
			stops.push(show(() => value.current));
			await tick();
			expect(value.loading).toBe(false);

			// No effect has run yet
			input.value = 2;

			expect(value.loading).toBe(true);
		});

		it('is not loading at the first look at a value held that is fresh', async () => {
			const { value, shown } = create(() => Promise.resolve(5), { freshFor: Infinity });
			shown()();
			await tick();

			const seen = looks(value);
			await tick();

			expect(seen).toEqual(['5']);
		});

		it('is not loading for whoever asks while nothing shows it, since nothing reads it', () => {
			const read = vi.fn(() => Promise.resolve(5));
			const { value } = create(read);

			expect(value.loading).toBe(false);
			expect(read).not.toHaveBeenCalled();
		});

		// "No position" is an answer: a page would swap its "—" for a spinner at
		// every block. The table's reads bring a number, never null
		it('is not loading while a null it was told is read again', async () => {
			const read = vi.fn(() => new Promise<null>(() => {})).mockResolvedValueOnce(null);
			const { value, shown } = create<null>(read);
			shown();
			await tick();

			value.refresh();

			expect(value.reading).toBe(true);
			expect(value.current).toBeNull();
			expect(value.loading).toBe(false);
		});

		it('is not loading with nothing to read', () => {
			const { value } = create(() => Promise.resolve(5), {}, null);

			expect(looks(value)).toEqual(['null']);
		});
	});

	describe('its key', () => {
		it('reads the key its `of` turns to, and shows nothing of the one before meanwhile', async () => {
			const slow = Promise.withResolvers<string>();
			const read = vi.fn((n: number) => (n === 1 ? Promise.resolve('first') : slow.promise));
			const { value, shown, set } = create(read);
			shown();
			await tick();
			expect(value.current).toBe('first');

			set(2);

			expect(value.current).toBeNull();
			expect(value.loading).toBe(true);
			slow.resolve('second');
			await tick();
			expect(value.current).toBe('second');
		});

		// The account changed while no page showed the deposits: whoever reads
		// them next must not get the account before's
		it('is the key named now for a reader that shows nothing, too', async () => {
			const { value, shown, set } = create((n) => Promise.resolve(`value ${n}`));
			const stop = shown();
			await tick();
			stop();
			await tick();
			expect(value.current).toBe('value 1');

			set(2);

			expect(value.current).toBeNull();
			expect(value.updatedAt).toBeNull();
		});

		it('reads nothing again when its `of` runs again and returns the same', async () => {
			const rebuilt = $state({ count: 0 });
			const read = vi.fn((_loan: { id: number }) => Promise.resolve(1));
			const value = new Web3Value({
				label: 'read test value',
				read,
				// A new object each time, as a loan read once a block is
				of: () => {
					void rebuilt.count;
					return [{ id: 7 }];
				},
				...alone
			});
			stops.push(show(() => value.current));
			await tick();

			rebuilt.count++;
			flushSync();
			await tick();

			expect(read).toHaveBeenCalledTimes(1);
		});

		it('shows a key it comes back to at once, and reads it again', async () => {
			const read = vi.fn((n: number) => Promise.resolve(n));
			const { value, shown, set } = create(read);
			shown();
			await tick();
			set(2);
			await tick();

			set(1);

			expect(value.current).toBe(1);
			expect(value.reading).toBe(true);
			expect(value.loading).toBe(false);
			expect(read).toHaveBeenCalledTimes(3);
		});

		it('is shared: two values of one reader and arguments make one read, and both hold it', async () => {
			const read = vi.fn(() => Promise.resolve({ rows: 1 }));
			const shared = { label: 'read test value', read, of: (): [] => [], ...alone };
			const one = new Web3Value(shared);
			const other = new Web3Value(shared);

			stops.push(show(() => [one.current, other.current]));
			await tick();

			expect(read).toHaveBeenCalledTimes(1);
			expect(other.current).toBe(one.current);
		});

		it("hands a read what its key last held, never another key's", async () => {
			const seen: (number | null)[] = [];
			const input = $state({ value: 1 });
			const value = new Web3Value({
				label: 'read test value',
				readWith: ({ previous }: ReaderContext<number>, n: number) => {
					seen.push(previous);
					return Promise.resolve(n);
				},
				of: () => [input.value],
				...alone
			});
			stops.push(show(() => value.current));
			await tick();
			input.value = 2;
			flushSync();
			await tick();

			value.refresh();
			await tick();

			expect(seen).toEqual([null, null, 2]);
		});

		it('forgets a key once nothing shows it, when told to', async () => {
			const read = vi.fn((n: number) => Promise.resolve(n));
			const { value, shown, set } = create(read, { forgetUnshown: true });
			shown();
			await tick();
			set(2);
			await tick();

			set(1);

			expect(value.current).toBeNull();
		});

		// A value keeps the entry of the key it names for as long as it names
		// it: an entry taken out of the cache as it was forgotten left the value
		// on one of its own, apart from whoever named the key next
		it('still shares its key after another holder forgot it unshown', async () => {
			const read = vi.fn(() => Promise.resolve({ rows: 1 }));
			const shared = { label: 'read test value', read, of: (): [] => [], ...alone };
			const kept = new Web3Value(shared);
			const forgetful = new Web3Value({ ...shared, forgetUnshown: true });
			void kept.current;
			const leave = show(() => forgetful.current);
			await tick();
			leave();
			await tick();
			expect(kept.current).toBeNull();
			read.mockClear();

			const later = new Web3Value(shared);
			stops.push(show(() => [kept.current, later.current]));
			await tick();

			expect(read).toHaveBeenCalledTimes(1);
			expect(kept.current).toBe(later.current);
			expect(kept.current).toEqual({ rows: 1 });
		});

		it('keeps the object it holds when a read again brings an equal one', async () => {
			const { value, shown } = create(() => Promise.resolve({ rows: [1n, 2n] }));
			shown();
			await tick();
			const held = value.current;

			value.refresh();
			await tick();

			expect(value.current).toBe(held);
		});
	});

	describe('every', () => {
		it('reads again at its period while it is shown, and not once nothing shows it', async () => {
			const read = vi.fn(() => Promise.resolve(1));
			const { shown } = create(read, { every: 1000 });
			const stop = shown();
			await tick();
			await tick(1000);
			expect(read).toHaveBeenCalledTimes(2);

			stop();
			await tick(5000);

			expect(read).toHaveBeenCalledTimes(2);
		});

		it('is read once a block on the block clock, with whatever else is', async () => {
			const read = vi.fn(() => Promise.resolve(1));
			const { shown } = create(read, { every: BLOCK_TIME_MS });
			shown();
			await tick();

			await tick(BLOCK_TIME_MS - 1);
			expect(read).toHaveBeenCalledTimes(1);
			await tick(1);

			expect(read).toHaveBeenCalledTimes(2);
		});

		it('joins the beat already running: its read goes out with the others, not a block after it was shown', async () => {
			const stopBeat = everyBlock(() => {});
			stops.push(stopBeat);
			await tick(BLOCK_TIME_MS / 2);
			const read = vi.fn(() => Promise.resolve(1));
			const { shown } = create(read, { every: BLOCK_TIME_MS });
			shown();
			await tick();

			await tick(BLOCK_TIME_MS / 2);

			expect(read).toHaveBeenCalledTimes(2);
		});

		it('reads nothing as it comes to be shown again while the value is younger than its period', async () => {
			const read = vi.fn(() => Promise.resolve(1));
			const { shown } = create(read, { every: 1000 });
			const stop = shown();
			await tick();
			stop();
			await tick(999);

			shown();
			await tick();
			expect(read).toHaveBeenCalledTimes(1);

			stops.splice(0).forEach((each) => each());
			await tick(1);
			shown();
			await tick();
			expect(read).toHaveBeenCalledTimes(2);
		});
	});

	describe('freshFor', () => {
		it('reads once for good with Infinity, however often it comes to be shown', async () => {
			const read = vi.fn(() => Promise.resolve(1));
			const { shown } = create(read, { freshFor: Infinity });
			const stop = shown();
			await tick();
			stop();
			await tick(60 * 60_000);

			shown();
			await tick();

			expect(read).toHaveBeenCalledTimes(1);
		});

		it('reads a value a transaction has landed since, as it comes to be shown', async () => {
			const read = vi.fn(() => Promise.resolve(1));
			const { shown } = create(read, { freshFor: Infinity, invalidatedBy: 'earn' });
			const stop = shown();
			await tick();
			stop();
			await tick();
			await invalidate(['earn']);
			expect(read).toHaveBeenCalledTimes(1);

			shown();
			await tick();

			expect(read).toHaveBeenCalledTimes(2);
		});

		it('reads again as it comes to be shown when a read has failed since the value it holds', async () => {
			const read = vi
				.fn(() => Promise.resolve(2))
				.mockResolvedValueOnce(1)
				.mockRejectedValueOnce(new Error('rpc down'));
			const { value, shown } = create(read, { freshFor: Infinity });
			const stop = shown();
			await tick();
			value.refresh();
			await tick();
			expect(value.current).toBe(1);
			stop();
			await tick();

			shown();
			await tick();

			expect(value.current).toBe(2);
		});

		it('reads again as it comes to be shown when the last read failed', async () => {
			const read = vi.fn(() => Promise.resolve(1)).mockRejectedValueOnce(new Error('rpc down'));
			const { value, shown } = create(read, { freshFor: Infinity });
			const stop = shown();
			await tick();
			expect(value.error?.message).toBe('rpc down');
			stop();
			await tick();

			shown();
			await tick();

			expect(value.current).toBe(1);
			expect(value.error).toBeNull();
		});
	});

	describe('invalidatedBy', () => {
		it('reads again when its kind of data changes while it is shown, keeping the value meanwhile', async () => {
			const fresh = Promise.withResolvers<number>();
			const read = vi.fn(() => fresh.promise).mockResolvedValueOnce(1);
			const { value, shown } = create(read, { invalidatedBy: 'earn' });
			shown();
			await tick();

			const refreshed = invalidate(['earn']);
			expect(value.current).toBe(1);
			expect(value.reading).toBe(true);
			expect(value.loading).toBe(false);
			fresh.resolve(2);
			await refreshed;

			expect(value.current).toBe(2);
		});

		it('leaves it alone when another kind of data changes', async () => {
			const read = vi.fn(() => Promise.resolve(1));
			const { shown } = create(read, { invalidatedBy: 'earn' });
			shown();
			await tick();

			await invalidate(['loans']);

			expect(read).toHaveBeenCalledTimes(1);
		});
	});

	describe('after a failure', () => {
		const rpcDown = () => Promise.reject(new Error('rpc down'));

		it('keeps the last value, and says why the read failed', async () => {
			const read = vi.fn<() => Promise<number>>(rpcDown).mockResolvedValueOnce(1);
			const { value, shown } = create(read);
			shown();
			await tick();

			value.refresh();
			await tick();

			expect(value.current).toBe(1);
			expect(value.error?.message).toBe('rpc down');
			expect(errorSpy).toHaveBeenCalledTimes(1);
		});

		it('shows nothing while its failure stands with dropOnFailure, and the value again once a read lands', async () => {
			const read = vi
				.fn(() => Promise.resolve(2))
				.mockResolvedValueOnce(1)
				.mockRejectedValueOnce(new Error('rpc down'));
			const { value, shown } = create(read, { dropOnFailure: true });
			shown();
			await tick();

			value.refresh();
			await tick();
			expect(value.current).toBeNull();
			expect(value.updatedAt).toBeNull();

			value.refresh();
			await tick();
			expect(value.current).toBe(2);
		});

		// Acted on, so what was held before the failure is nobody's to act on
		it('hands whoever asks for one a read of it, not the value held under a failure, with dropOnFailure', async () => {
			const read = vi
				.fn(() => Promise.resolve(2))
				.mockResolvedValueOnce(1)
				.mockRejectedValueOnce(new Error('rpc down'));
			const { value, shown } = create(read, { dropOnFailure: true });
			shown();
			await tick();
			value.refresh();
			await tick();

			await expect(value.loadedValue()).resolves.toBe(2);
		});

		// Nothing else reads a value with no period again: a state object's failure
		// stood until a Retry was pressed, and a silent one for good
		it('reads again on its own while it is shown, when it has no period', async () => {
			const read = vi.fn(() => Promise.resolve(1)).mockRejectedValueOnce(new Error('rpc down'));
			const { value, shown } = create(read);
			shown();
			await tick();

			await tick(retryDelay(1) - 1);
			expect(read).toHaveBeenCalledTimes(1);
			await tick(1);

			expect(value.current).toBe(1);
		});

		it('reads again at its period only, when it has one', async () => {
			const period = 4 * retryDelay(1);
			const read = vi.fn(rpcDown);
			const { shown } = create(read, { every: period });
			shown();
			await tick();
			expect(read).toHaveBeenCalledTimes(1);

			await tick(period - 1);
			expect(read).toHaveBeenCalledTimes(1);
			await tick(1);
			expect(read).toHaveBeenCalledTimes(2);
		});

		it('reads nothing on its own once nothing shows it', async () => {
			const read = vi.fn(rpcDown);
			const { shown } = create(read);
			const stop = shown();
			await tick();
			stop();
			await tick();

			await tick(10 * 60_000);

			expect(read).toHaveBeenCalledTimes(1);
			expect(vi.getTimerCount()).toBe(0);
		});
	});

	describe('asked by what shows nothing', () => {
		// What the value's reader asks of the chain is answered by the call for a
		// block (calls.ts). A Retry, and a form that acts on the value as it is
		// now, are not answered by that: they ask the chain
		function staked() {
			const chain = { stake: 5n };
			const send = vi.fn(async () => [{ status: 'success' as const, result: chain.stake }]);
			const { value, shown } = create(() => shareCalls<bigint>([['call', 'userStates']], send)[0]!);
			return { chain, send, value, shown };
		}

		it('asks the chain anew on a refresh', async () => {
			const { chain, send, value, shown } = staked();
			shown();
			await tick();
			chain.stake = 6n;

			value.refresh();
			await tick();

			expect(send).toHaveBeenCalledTimes(2);
			expect(value.current).toBe(6n);
		});

		it('asks the chain anew for the value as it is now', async () => {
			const { chain, send, value, shown } = staked();
			shown();
			await tick();
			chain.stake = 6n;

			expect(await value.freshValue()).toBe(6n);
			expect(send).toHaveBeenCalledTimes(2);
		});

		// The read in progress began as the value came to be shown, and a call
		// made earlier in the block answered it: whoever acts is not handed that
		it('freshValue replaces a read in progress from an earlier turn, which a call made before it may have answered', async () => {
			const chain = { stake: 5n };
			const send = vi.fn(async () => [{ status: 'success' as const, result: chain.stake }]);
			const landed = Promise.withResolvers<void>();
			const read = vi.fn(async () => {
				const stake = await shareCalls<bigint>([['call', 'userStates']], send)[0]!;
				// The second read is not held up
				if (read.mock.calls.length === 1) await landed.promise;
				return stake;
			});
			const { value, shown } = create(read);
			// Another reader made the call earlier in the block
			await shareCalls<bigint>([['call', 'userStates']], send)[0]!;
			chain.stake = 6n;
			shown();
			await tick();
			expect(read).toHaveBeenCalledTimes(1);

			const fresh = value.freshValue();
			landed.resolve();

			expect(await fresh).toBe(6n);
			expect(read).toHaveBeenCalledTimes(2);
			expect(send).toHaveBeenCalledTimes(2);
		});

		// A check that reads another value as that one comes to be shown, or
		// after the same transaction: neither is put in order, and one read serves both
		it('freshValue joins a read that began in the turn it is asked in', async () => {
			const read = vi.fn(() => Promise.resolve(1));
			const { value, shown } = create(read);

			shown();
			const asks = [value.freshValue(), value.freshValue()];

			expect(await Promise.all(asks)).toEqual([1, 1]);
			expect(read).toHaveBeenCalledTimes(1);
		});

		it('loadedValue waits for a read in progress, whenever it began', async () => {
			const landed = Promise.withResolvers<number>();
			const read = vi.fn(() => landed.promise);
			const { value, shown } = create(read);
			shown();
			await tick();

			const loaded = value.loadedValue();
			landed.resolve(1);

			expect(await loaded).toBe(1);
			expect(read).toHaveBeenCalledTimes(1);
		});

		it('freshValue reads now and resolves with the value, or rejects with the failure', async () => {
			const read = vi.fn(() => Promise.resolve(1)).mockRejectedValueOnce(new Error('rpc down'));
			const { value } = create(read);

			await expect(value.freshValue()).rejects.toThrow('rpc down');
			await expect(value.freshValue()).resolves.toBe(1);
		});

		it('freshValue rejects while there is nothing to read', async () => {
			const { value } = create(() => Promise.resolve(1), {}, null);

			// The layer's own, told by its reason: its sentence is for a log
			await expect(value.freshValue()).rejects.toMatchObject({
				name: 'Web3ReadError',
				reason: 'nothingAsked',
				message: 'Failed to read test value: nothing is asked for'
			});
		});

		it('loadedValue hands back the value held without reading, and reads when there is none', async () => {
			const read = vi.fn(() => Promise.resolve(1));
			const { value } = create(read);

			await expect(value.loadedValue()).resolves.toBe(1);
			await expect(value.loadedValue()).resolves.toBe(1);

			expect(read).toHaveBeenCalledTimes(1);
		});

		it('an effect that asks is not run again by what the read brings', async () => {
			const { value } = create(() => Promise.resolve(1));
			let runs = 0;
			stops.push(
				show(() => {
					runs++;
					value.refresh();
					void value.freshValue();
				})
			);

			await tick();
			flushSync();

			expect(runs).toBe(1);
		});
	});

	// What a state object read in turn (the initiatives, then their states) and guarded
	// with a guard of its own: here the second's reader is called with what the first holds
	describe('a value whose `of` reads another', () => {
		function chain() {
			const account = $state({ value: 'A' as string | null });
			const lists: Record<string, PromiseWithResolvers<string[]>> = {};
			const readList = vi.fn(
				(who: string) => (lists[who] = Promise.withResolvers<string[]>()).promise
			);
			const readStates = vi.fn((names: string[]) =>
				Promise.resolve(names.map((name) => `${name}!`))
			);
			const list = new Web3Value({
				label: 'read the list',
				read: readList,
				of: () => (account.value === null ? null : [account.value]),
				...alone
			});
			const states = new Web3Value({
				label: 'read the states',
				read: readStates,
				of: () => {
					const names = list.current;
					return names && names.length > 0 ? [names] : null;
				},
				...alone
			});
			stops.push(show(() => states.current));
			return { account, list, states, lists, readList, readStates };
		}

		it('is read once the other has landed, with what it brought', async () => {
			const { states, lists, readList, readStates } = chain();
			await tick();
			expect(readList).toHaveBeenCalledTimes(1);
			expect(readStates).not.toHaveBeenCalled();

			lists.A!.resolve(['x', 'y']);
			await tick();

			expect(readStates).toHaveBeenCalledWith(['x', 'y']);
			expect(states.current).toEqual(['x!', 'y!']);
		});

		it('reads nothing while the other holds an empty list', async () => {
			const { states, lists, readStates } = chain();
			lists.A!.resolve([]);
			await tick();

			expect(readStates).not.toHaveBeenCalled();
			expect(states.current).toBeNull();
		});

		it('is read again only when a read of the other brings something else', async () => {
			const { list, states, lists, readStates } = chain();
			lists.A!.resolve(['x']);
			await tick();

			list.refresh();
			lists.A!.resolve(['x']);
			await tick();
			expect(readStates).toHaveBeenCalledTimes(1);

			list.refresh();
			lists.A!.resolve(['x', 'z']);
			await tick();
			expect(readStates).toHaveBeenCalledTimes(2);
			expect(states.current).toEqual(['x!', 'z!']);
		});

		// A slow refresh for A gave the states its list after a later one for B had
		it('never shows what the account before listed, though its list lands after the switch', async () => {
			const { account, states, lists, readStates } = chain();
			await tick();

			account.value = 'B';
			flushSync();
			lists.A!.resolve(['of A']);
			await tick();
			expect(readStates).not.toHaveBeenCalled();
			expect(states.current).toBeNull();

			lists.B!.resolve(['of B']);
			await tick();
			expect(readStates).toHaveBeenCalledTimes(1);
			expect(states.current).toEqual(['of B!']);
		});
	});

	// With nothing showing them, the values `of` reads hold what they last
	// read, or nothing: a value form asks them first, in the same form
	describe('a value whose `of` reads another, asked by what shows nothing', () => {
		// The troves an account holds, and their debt: 100 each
		function debts() {
			const account = { troves: ['1'] };
			const readList = vi.fn((_owner: string) => Promise.resolve([...account.troves]));
			const list = new Web3Value<string[]>({
				label: 'list troves',
				read: readList,
				of: () => ['0xabc']
			});
			const readDebt = vi.fn((ids: string[]) => Promise.resolve(ids.length * 100));
			const debt = new Web3Value<number>({
				label: 'read the debt',
				read: readDebt,
				of: () => (list.current ? [list.current] : null)
			});
			return { account, list, debt, readList, readDebt };
		}

		it('hands back, as the value now, the one for what the other holds on the chain now', async () => {
			const { account, debt } = debts();
			// A page showed both, and left
			show(() => debt.current)();
			await tick();
			expect(await debt.loadedValue()).toBe(100);

			account.troves = ['1', '2'];
			await tick(BLOCK_TIME_MS * 3);

			expect(await debt.freshValue()).toBe(200);
		});

		it('reads the other first when nothing ever showed either', async () => {
			const first = debts();
			expect(await first.debt.freshValue()).toBe(100);

			const second = debts();
			expect(await second.debt.loadedValue()).toBe(100);
			expect(second.readList).toHaveBeenCalledTimes(1);
		});

		it('asks the other for the value it holds, when it is asked for the one held and holds none', async () => {
			const { list, debt, readList } = debts();
			await list.loadedValue();

			expect(await debt.loadedValue()).toBe(100);
			expect(readList).toHaveBeenCalledTimes(1);
		});

		it('hands back the value held without a read of the other', async () => {
			const { account, debt, readList } = debts();
			await debt.freshValue();
			const reads = readList.mock.calls.length;

			account.troves = ['1', '2'];

			expect(await debt.loadedValue()).toBe(100);
			expect(readList).toHaveBeenCalledTimes(reads);
		});

		it('rejects with the failure of the other when that leaves it nothing to read', async () => {
			const { debt, readList } = debts();
			readList.mockRejectedValue(new Error('no route to the node'));

			await expect(debt.freshValue()).rejects.toThrow('no route to the node');
		});

		it('asks a value `of` comes to read only once another has landed', async () => {
			const owner = new Web3Value<string>({
				label: 'read the owner',
				read: () => Promise.resolve('0xabc'),
				of: () => []
			});
			const readList = vi.fn((_owner: string) => Promise.resolve(['1', '2']));
			const list = new Web3Value<string[]>({
				label: 'list troves',
				read: readList,
				of: () => ['0xdef']
			});
			const debt = new Web3Value<number>({
				label: 'read the debt',
				read: (_owner: string, ids: string[]) => Promise.resolve(ids.length * 100),
				of: () => (owner.current && list.current ? [owner.current, list.current] : null)
			});

			expect(await debt.freshValue()).toBe(200);
		});

		it('shows none of them: asked from an effect, they are read for the ask and no more', async () => {
			const { debt, readList, readDebt } = debts();
			stops.push(
				$effect.root(() => {
					$effect(() => void debt.freshValue());
				})
			);
			flushSync();
			await tick();
			expect(readDebt).toHaveBeenCalledTimes(1);
			const reads = readList.mock.calls.length;

			await tick(BLOCK_TIME_MS * 3);

			expect(readList).toHaveBeenCalledTimes(reads);
			expect(readDebt).toHaveBeenCalledTimes(1);
		});

		it('meets one read when it is asked twice at once, and reads the other once', async () => {
			const { debt, readList, readDebt } = debts();

			const [one, two] = await Promise.all([debt.freshValue(), debt.freshValue()]);

			expect([one, two]).toEqual([100, 100]);
			expect(readList).toHaveBeenCalledTimes(1);
			expect(readDebt).toHaveBeenCalledTimes(1);
		});
	});

	// What it asked for is no longer shown: sending the rest of it is waste
	it('stops a read that takes its signal once nothing shows it', async () => {
		const signals: AbortSignal[] = [];
		const value = new Web3Value({
			label: 'read test value',
			readWith: ({ signal }: ReaderContext<number>) => {
				signals.push(signal);
				return new Promise<number>(() => {});
			},
			of: () => [],
			...alone
		});
		const stop = show(() => value.current);
		expect(signals[0]!.aborted).toBe(false);

		stop();
		await tick();

		expect(signals[0]!.aborted).toBe(true);
		expect(errorSpy).not.toHaveBeenCalled();
	});
});

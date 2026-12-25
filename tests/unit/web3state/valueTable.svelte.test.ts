import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { flushSync } from 'svelte';
import { drop, invalidate, Web3Value } from '#lib/web3state/index.js';
import type { Web3ValueOptions } from '#lib/web3state/web3Value.svelte.js';
import { config, blockTimeOf } from '#lib/web3state/config.js';
import { emptyCache, emptyRead, show } from '#lib/web3state/testing.svelte.js';
import {
	explore,
	initial,
	ValueModel,
	type Args,
	type Event,
	type Model,
	type ModelOptions,
	type Reached,
	type Seen
} from './valueModel.js';

// The table of a value: every standing the model reaches (valueModel.ts),
// and what every event makes of it. The real Web3Value is walked the
// shortest way to each standing and handed each event, and what whoever looks
// at it then finds is compared with what the model says. A cell where they
// differ is a behaviour nobody wrote down, or wrote down wrong.

const timings = {
	block: blockTimeOf(1),
	debounce: config.debounceMs,
	retryDelay: config.retryDelay
};

// One set of arguments, and none: the whole table, printed in valueTable.md
const ONE: readonly Event[] = [
	'show',
	'leave',
	'no args',
	'args A',
	'block',
	'typing stops',
	'transaction',
	'other transaction',
	'drop',
	'lands A',
	'fails A',
	'refresh()',
	'freshValue()',
	'loadedValue()'
];
// And a second set, for what a change of arguments finds and leaves: what
// happens to a value, without the asks the table above has in every standing
const TWO: readonly Event[] = [
	'show',
	'leave',
	'args A',
	'args B',
	'block',
	'typing stops',
	'transaction',
	'drop',
	'lands A',
	'lands B',
	'fails A',
	'fails B'
];

// The real value, driven by the model's events
function realValue(options: ModelOptions) {
	const args = $state<{ now: Args }>({ now: 'A' });
	const pending: Record<'A' | 'B', { land: () => void; fail: () => void } | null> = {
		A: null,
		B: null
	};
	let reads = 0;
	// Each read is a number, which its value is: `current` says which read brought it
	const read = (of: 'A' | 'B') =>
		new Promise<number>((resolve, reject) => {
			const number = ++reads;
			pending[of] = {
				land: () => resolve(number),
				fail: () => reject(new Error('the read failed'))
			};
		});
	const real: Partial<Web3ValueOptions<number>> = {
		...(options.every !== undefined && { every: options.every * timings.block }),
		...(options.freshFor !== undefined && { freshFor: options.freshFor * timings.block }),
		...(options.tagged && { invalidatedBy: ['loans'] }),
		...(options.dropOnFailure && { dropOnFailure: true }),
		...(options.forgetUnshown && { forgetUnshown: true }),
		...(options.droppedBy && { droppedBy: 'quotes' }),
		...(options.debounce && { debounce: true }),
		...(options.keepWhileLoading && { keepWhileLoading: true })
	};
	const value = new Web3Value<number>({
		label: 'walk the table',
		read,
		of: () => (args.now === null ? null : [args.now]),
		...real
	});
	let leave: (() => void) | undefined;
	const settle = async () => {
		flushSync();
		await vi.advanceTimersByTimeAsync(0);
	};

	return {
		async apply(event: Event) {
			switch (event) {
				case 'show':
					leave = show(() => [value.current, value.loading, value.reading, value.error]);
					break;
				case 'leave':
					leave?.();
					leave = undefined;
					break;
				case 'args A':
					args.now = 'A';
					break;
				case 'args B':
					args.now = 'B';
					break;
				case 'no args':
					args.now = null;
					break;
				case 'block':
					await vi.advanceTimersByTimeAsync(timings.block);
					break;
				case 'typing stops':
					await vi.advanceTimersByTimeAsync(timings.debounce);
					break;
				case 'transaction':
					void invalidate(['loans']);
					break;
				case 'other transaction':
					void invalidate(['earn']);
					break;
				case 'drop':
					drop(['quotes']);
					break;
				case 'lands A':
				case 'lands B':
					pending[event === 'lands A' ? 'A' : 'B']!.land();
					break;
				case 'fails A':
				case 'fails B':
					pending[event === 'fails A' ? 'A' : 'B']!.fail();
					break;
				case 'refresh()':
					value.refresh();
					break;
				case 'freshValue()':
					value.freshValue().catch(() => {});
					break;
				case 'loadedValue()':
					value.loadedValue().catch(() => {});
					break;
			}
			await settle();
		},
		seen(): Seen {
			return {
				current: value.current,
				loading: value.loading,
				reading: value.reading,
				error: value.error !== null,
				updatedAt: value.updatedAt !== null,
				chainId: value.chainId !== null,
				reads
			};
		},
		async end() {
			leave?.();
			await settle();
			// Its own two, not every value there is: thousands are walked
			emptyRead(read, ['A']);
			emptyRead(read, ['B']);
		}
	};
}

const says = (seen: Seen) =>
	`current ${seen.current === null ? 'none' : `of read ${seen.current}`}, ${seen.loading ? 'loading' : 'not loading'}, ${seen.reading ? 'being read' : 'not being read'}, ${seen.error ? 'error' : 'no error'}, ${seen.updatedAt ? 'dated' : 'undated'}, ${seen.chainId ? 'says its chain' : 'says no chain'}, ${seen.reads} read${seen.reads === 1 ? '' : 's'} begun`;

// Every cell of the table where the real value does something else: the
// standing, the event, and the two answers
async function disagreements(
	options: ModelOptions,
	events: readonly Event[],
	limit: number,
	within = Infinity
): Promise<{ cells: number; standings: number; found: string[] }> {
	const model = new ValueModel(options, timings);
	const reached = explore(model, events, limit, within);
	const found = new Map<string, string>();
	let cells = 0;
	for (const standing of reached.values()) {
		for (const event of standing.next.keys()) {
			cells++;
			const real = realValue(options);
			let at: Model = initial();
			let signature = standing.path.length === 0 ? standing.signature : model.signature(at);
			for (const step of [...standing.path, event]) {
				await real.apply(step);
				const next = model.step(at, step);
				const [expected, got] = [says(model.seen(next)), says(real.seen())];
				if (expected !== got) {
					const cell = `${signature}  --${step}-->`;
					if (!found.has(cell))
						found.set(
							cell,
							`${cell}\n    the model: ${expected}\n    the value: ${got}\n    reached by: ${[...standing.path, event].join(', ')}`
						);
					break;
				}
				at = next;
				signature = model.signature(at);
			}
			await real.end();
		}
	}
	return { cells, standings: reached.size, found: [...found.values()] };
}

// The table as text: a row for each standing, a column for each event, and in
// each cell the row the event leads to, with `+` where it begins a read
function printed(model: ValueModel, reached: Map<string, Reached>, events: readonly Event[]) {
	const rows = [...reached.values()];
	const numberOf = new Map(rows.map((row, index) => [row.signature, index + 1]));
	const describeRow = ({ model: m }: Reached) => {
		const kept = m.kept.A;
		const retry = model.retryIn(m, 'A');
		return [
			m.shown ? 'shown' : 'not shown',
			m.args === null ? 'no arguments' : 'arguments',
			`holds ${model.standing(m, 'A')}`,
			kept.failed
				? `last read failed${model.period === null ? ` (${Math.min(kept.failures, 4)} in a row)` : ''}`
				: kept.held
					? 'last read landed'
					: 'never read',
			`read: ${model.reading(m, 'A')}`,
			...(retry === null ? [] : [`retry in ${retry} block${retry === 1 ? '' : 's'}`])
		].join(', ');
	};
	const used = events.filter((event) => rows.some((row) => row.next.has(event)));
	const lines = rows.map((row, index) => {
		const cells = used.map((event) => {
			const to = row.next.get(event);
			if (to === undefined) return `${event}: can't`;
			const reads = model.step(row.model, event).reads > row.model.reads;
			return `${event}: ${reads ? '+' : ''}${numberOf.get(to)}`;
		});
		const says_ = says(model.seen(row.model)).replace(
			/, says (its|no) chain, \d+ reads? begun$/,
			''
		);
		return `${index + 1}. ${describeRow(row)}\n   looks: ${says_}\n   ${cells.join(' | ')}`;
	});
	return lines.join('\n\n');
}

// Each option on its own, and every combination a value of the app is made with
const OPTIONS: Record<string, ModelOptions> = {
	'no options': {},
	'every Infinity': { every: Infinity },
	'every 5 blocks': { every: 5 },
	'freshFor Infinity': { freshFor: Infinity },
	invalidatedBy: { tagged: true },
	dropOnFailure: { dropOnFailure: true },
	forgetUnshown: { forgetUnshown: true },
	droppedBy: { droppedBy: true },
	debounce: { debounce: true },
	keepWhileLoading: { keepWhileLoading: true },
	'every Infinity, invalidatedBy': { every: Infinity, tagged: true },
	'every Infinity, invalidatedBy, forgetUnshown, droppedBy': {
		every: Infinity,
		tagged: true,
		forgetUnshown: true,
		droppedBy: true
	},
	'every Infinity, freshFor 5 blocks, invalidatedBy': {
		every: Infinity,
		freshFor: 5,
		tagged: true
	},
	'every Infinity, freshFor Infinity, invalidatedBy': {
		every: Infinity,
		freshFor: Infinity,
		tagged: true
	},
	'forgetUnshown, debounce, keepWhileLoading': {
		forgetUnshown: true,
		debounce: true,
		keepWhileLoading: true
	},
	'forgetUnshown, debounce, droppedBy, dropOnFailure': {
		forgetUnshown: true,
		debounce: true,
		droppedBy: true,
		dropOnFailure: true
	}
};

// More standings than this and the exploration was cut short
const LIMIT = 5000;

describe('the table of a Web3Value', () => {
	let errorSpy: ReturnType<typeof vi.spyOn>;

	beforeEach(() => {
		vi.useFakeTimers();
		errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
	});

	afterEach(() => {
		emptyCache();
		errorSpy.mockRestore();
		vi.useRealTimers();
	});

	describe.each(Object.entries(OPTIONS))('%s', (_name, options) => {
		it('does, for one set of arguments, what the model says in every standing at every event', async () => {
			const { cells, standings, found } = await disagreements(options, ONE, LIMIT);

			expect(standings).toBeLessThan(LIMIT);
			expect(cells).toBeGreaterThan(0);
			expect(found.join('\n\n')).toBe('');
		}, 60_000);

		// The standings are too many to walk them all (thousands, each with a
		// dozen events): those within six events of a value just made are
		it('does so with a second set of arguments, in every standing six events away or nearer', async () => {
			const { cells, found } = await disagreements(options, TWO, LIMIT * 20, 5);

			expect(cells).toBeGreaterThan(0);
			expect(found.join('\n\n')).toBe('');
		}, 60_000);
	});

	// One table is printed, for whoever reads it: the others are as long or
	// longer, and say what the model says
	it('is printed, for a value with no options, as valueTable.md says', async () => {
		const model = new ValueModel({}, timings);

		await expect(
			`# A Web3Value with no options\n\nEvery standing it can be in, numbered, with what whoever looks at it finds, and the standing each event leads to (\`+\` where the event begins a read). Printed by \`valueTable.svelte.test.ts\` from \`valueModel.ts\`.\n\n\`\`\`text\n${printed(model, explore(model, ONE, LIMIT), ONE)}\n\`\`\`\n`
		).toMatchFileSnapshot('./valueTable.md');
	});
});

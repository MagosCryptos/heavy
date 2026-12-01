import { asOwnDerived } from './ownDerived.js';

/**
 * A figure worked out from values, kept until one of them changes, that
 * shows them: `new Web3Derived([list, live], (list, live) => …)`, where
 * `work` is handed what each holds now. It is what a `$derived` over values
 * is for a component, for whatever is made outside one (a state object's
 * field): a `$derived` no effect owns can't show a value, and a Web3Value
 * refuses to be read in one. What it is made from is Web3Values and other
 * Web3Deriveds; `work` may read anything else that is reactive, and the
 * other fields of the values it was made from, but no other value.
 */
export class Web3Derived<T, From extends readonly { readonly current: unknown }[] = []> {
	// The values it shows: the ones it was made from, and those the
	// Web3Deriveds among them show
	readonly #shows: ReadonlySet<{ readonly current: unknown }>;
	readonly #work: () => T;
	readonly #worked = $derived.by(() => asOwnDerived(this.#shows, () => this.#work()));

	constructor(
		from: readonly [...From],
		work: (
			...currents: { [K in keyof From]: From[K] extends { readonly current: infer C } ? C : never }
		) => T
	) {
		this.#shows = new Set(
			from.flatMap((source) => (source instanceof Web3Derived ? [...source.#shows] : [source]))
		);
		this.#work = () =>
			(work as (...currents: unknown[]) => T)(
				...from.map((source) => (source instanceof Web3Derived ? source.#worked : source.current))
			);
	}

	/** The figure, worked out from what the values hold now; whatever reads it in an effect shows them */
	get current(): T {
		// Read where it is read: in a page's effect that is the page showing
		// them, which the $derived below can't do for it
		for (const value of this.#shows) void value.current;
		return this.#worked;
	}
}

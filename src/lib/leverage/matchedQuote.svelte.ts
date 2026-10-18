// A swap quote taken as a leverage form changes. The price a swap fills at
// is the pool's, not the oracle's, so the trove borrows what the exchange
// quotes; and a quote read after an await could pair one input's flash loan
// with another's. So each quote carries the inputs it was taken for, and it is
// the form's current quote only while they still match what is on screen.
// The multiply and loan leverage forms each wrote this out.

import { AsyncValue } from '#lib/utils/asyncValue.svelte.js';
import { poll } from '#lib/utils/poll.js';
import { InsufficientLiquidityError } from './quotes.js';

// The quote is padded by 0.05% slippage, which a moving pool uses up in
// minutes; a stale one fails its simulation at submit
const QUOTE_REFRESH_MS = 30_000;

export interface MatchedQuoteOptions<Inputs extends object, Quote extends object> {
	/** What the form says now. A quote is taken for these, and is current only while they still match. */
	inputs: () => Inputs;
	/** Whether these inputs are worth a quote at all: an amount, a change, a branch that is open */
	wanted: () => boolean;
	/** The quote for those inputs */
	take: (inputs: Inputs) => Promise<Quote>;
}

/** Create during component initialisation, as an AsyncValue is */
export class MatchedQuote<Inputs extends object, Quote extends object> {
	readonly #value: AsyncValue<Quote & Inputs>;

	/**
	 * The quote for the form as it stands, with the inputs it was taken for; null
	 * while there is none: not taken yet, taken for inputs that have since changed,
	 * or not wanted. Until then the page shows an estimate.
	 */
	readonly current: (Quote & Inputs) | null;
	/** The exchange can't fill a swap this size */
	readonly noLiquidity: boolean;
	/** The swap couldn't be quoted, for any other reason, and there is no earlier quote to show */
	readonly unavailable: boolean;

	constructor(options: MatchedQuoteOptions<Inputs, Quote>) {
		this.#value = new AsyncValue<Quote & Inputs>(
			() => {
				const inputs = options.inputs();
				if (!options.wanted()) return null;
				return async () => ({ ...(await options.take(inputs)), ...inputs });
			},
			{ label: 'quote the leverage swap', debounce: 400 }
		);
		$effect(() => poll(() => this.#value.refresh(), QUOTE_REFRESH_MS));

		this.current = $derived.by(() => {
			const quote = this.#value.current;
			if (!quote) return null;
			const inputs = options.inputs();
			const matches = (Object.keys(inputs) as (keyof Inputs)[]).every((key) =>
				Object.is(quote[key], inputs[key])
			);
			return matches ? quote : null;
		});
		this.noLiquidity = $derived(this.#value.error instanceof InsufficientLiquidityError);
		this.unavailable = $derived(
			this.#value.failed && this.#value.current === null && !this.noLiquidity
		);
	}

	/** A quote is being taken */
	get loading() {
		return this.#value.loading;
	}
}

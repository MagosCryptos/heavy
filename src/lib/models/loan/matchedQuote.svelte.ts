// A swap quote taken as a leverage form changes. The price a swap fills at
// is the pool's, not the oracle's, so the trove borrows what the exchange
// quotes; and a quote read after an await could pair one input's flash loan
// with another's. So each quote carries the inputs it was taken for, and it is
// the form's current quote only while they still match what is on screen.
// The multiply and loan leverage forms each wrote this out.

import { derivedQuery, type Web3Query } from '#lib/utils/reactive/web3Query.svelte.js';
import { onInvalidate } from '#lib/utils/reactive/invalidation.js';
import { everyBlock } from '#lib/utils/reactive/blockClock.js';
import { InsufficientLiquidityError } from '#lib/internals/leverage/quotes.js';
import { FlashLoanTooLargeError } from '#lib/internals/leverage/flashLoans.js';

// The quote is padded by 0.05% slippage, which a moving pool uses up in
// minutes; a stale one fails its simulation at submit. It is read again once
// a block, the most often the pools can move.

/** Create during component initialisation, as a derived query is */
export class MatchedQuote<Inputs extends object, Quote extends object> {
	readonly #value: Web3Query<Quote & Inputs>;
	// The quote a step was built from when its simulation reverted: the market
	// has left it behind, so it is never current again, even before the fresh
	// one lands (a refresh keeps the old value until then)
	#moved = $state.raw<(Quote & Inputs) | null>(null);

	/**
	 * The quote for the form as it stands, with the inputs it was taken for; null
	 * while there is none: not taken yet, taken for inputs that have since changed,
	 * not wanted, or for a flash loan Balancer can't make. Until then the page
	 * shows an estimate.
	 */
	readonly current: (Quote & Inputs) | null;
	/** The exchange can't fill a swap this size */
	readonly noLiquidity: boolean;
	/**
	 * The flash loan is more of the collateral than Balancer holds: what it
	 * holds, the most it can lend; null otherwise
	 */
	readonly flashLoanLimit: bigint | null;
	/** The swap couldn't be quoted, for any other reason, and there is no earlier quote to show */
	readonly unavailable: boolean;

	constructor(options: {
		/** Names the quote among the others: the inputs, with it, are its key */
		name: string;
		/** What the form says now. A quote is taken for these, and is current only while they still match. */
		inputs: () => Inputs;
		/** Whether these inputs are worth a quote at all: an amount, a change, a branch that is open */
		wanted: () => boolean;
		/** The quote for those inputs */
		take: (inputs: Inputs) => Promise<Quote>;
	}) {
		this.#value = derivedQuery<Quote & Inputs>(
			() => {
				const inputs = options.inputs();
				if (!options.wanted()) return null;
				return {
					key: ['quote', options.name, inputs],
					read: async () => ({ ...(await options.take(inputs)), ...inputs })
				};
			},
			// A quote the market has moved past is not shown on a visit back
			{ label: 'quote the leverage swap', debounce: true, forgetUnshown: true }
		);
		$effect(() => everyBlock(() => this.#value.refresh()));
		$effect(() =>
			onInvalidate('quotes', () => {
				this.#moved = this.#value.current;
				this.#value.refresh();
			})
		);

		this.current = $derived.by(() => {
			const quote = this.#value.current;
			if (!quote || quote === this.#moved) return null;
			// A reload found that Balancer can no longer lend this flash loan: the
			// quote kept from before can't be sent either
			if (this.#value.lastFailure instanceof FlashLoanTooLargeError) return null;
			const inputs = options.inputs();
			const matches = (Object.keys(inputs) as (keyof Inputs)[]).every((key) =>
				Object.is(quote[key], inputs[key])
			);
			return matches ? quote : null;
		});
		this.noLiquidity = $derived(this.#value.lastFailure instanceof InsufficientLiquidityError);
		this.flashLoanLimit = $derived(
			this.#value.lastFailure instanceof FlashLoanTooLargeError
				? this.#value.lastFailure.available
				: null
		);
		this.unavailable = $derived(
			this.#value.failed &&
				this.#value.current === null &&
				!this.noLiquidity &&
				this.flashLoanLimit === null
		);
	}

	/** A quote is being taken */
	get loading() {
		return this.#value.loading;
	}
}

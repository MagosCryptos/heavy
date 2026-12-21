// A swap quote taken as a leverage form changes. The price a swap fills at
// is the pool's, not the oracle's, so the trove borrows what the exchange
// quotes; and a quote read after an await could pair one input's flash loan
// with another's. So each quote carries the inputs it was taken for, and it is
// the form's current quote only while they still match what is on screen.
// The multiply and loan leverage forms each wrote this out.

import { Web3Value } from '#lib/web3state/index.js';
import { InsufficientLiquidityError } from '#lib/internals/leverage/quotes.js';
import { FlashLoanTooLargeError } from '#lib/internals/leverage/flashLoans.js';

// The quote is padded by 0.05% slippage, which a moving pool uses up in
// minutes. It is read again once a block, the most often the pools can move,
// and as its step is sent the exchange is asked once more: one the price has
// moved against reverts in the simulation, and one it has moved in favour of
// is refused there (`assertQuoteStands`).

/** Create during component initialisation */
export class MatchedQuote<Inputs extends object, Quote extends object> {
	readonly #value: Web3Value<Quote & Inputs>;

	/**
	 * The quote for the form as it stands, with the inputs it was taken for; null
	 * while there is none: not taken yet, taken for inputs that have since changed,
	 * not wanted, or not confirmed by the latest reload, which failed. Until then
	 * the page shows an estimate.
	 */
	readonly current: (Quote & Inputs) | null;
	/** The exchange can't fill a swap this size */
	readonly noLiquidity: boolean;
	/**
	 * The flash loan is more of the collateral than Balancer holds: what it
	 * holds, the most it can lend; null otherwise
	 */
	readonly flashLoanLimit: bigint | null;
	/** The swap couldn't be quoted, for any other reason */
	readonly unavailable: boolean;

	constructor(options: {
		/** What the form says now. A quote is taken for these, and is current only while they still match. */
		inputs: () => Inputs;
		/** Whether these inputs are worth a quote at all: an amount, a change, a branch that is open */
		wanted: () => boolean;
		/** The quote for those inputs */
		take: (inputs: Inputs) => Promise<Quote>;
	}) {
		this.#value = new Web3Value<Quote & Inputs>({
			label: 'quote the leverage swap',
			debounce: true,
			// A quote the market has moved past is not shown on a visit back
			forgetUnshown: true,
			// Nor once a step built from it reverted: it is dropped at once
			droppedBy: 'quotes',
			// It is what the form sends, so one a reload couldn't confirm goes:
			// the exchange can't fill it, Balancer can't lend it, or neither
			// could be asked
			dropOnFailure: true,
			// The quote for what the form says, carrying what it was taken for
			read: async (inputs: Inputs) => ({ ...(await options.take(inputs)), ...inputs }),
			of: () => {
				const inputs = options.inputs();
				return options.wanted() ? [inputs] : null;
			}
		});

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
		this.flashLoanLimit = $derived(
			this.#value.error instanceof FlashLoanTooLargeError ? this.#value.error.available : null
		);
		this.unavailable = $derived(
			this.#value.error !== null && !this.noLiquidity && this.flashLoanLimit === null
		);
	}

	/** The first quote for what the form says is being taken */
	get loading() {
		return this.#value.loading;
	}
}

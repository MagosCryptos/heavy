// Reads a store runs in turn, where a later read is asked with what an earlier
// one brought: governance reads the states of the initiatives it listed, the
// troves check for the loans their listing lacks. Each Web3Query shows the
// read it was last asked for, so a run that a newer one has overtaken must ask
// nothing more: it would be asked last, and win. A run here stops at its next
// step once it is overtaken or stopped, and the store writes no check.

/** Awaits `work` for a run: what it brings, or its failure, while the run is the latest */
type Step = <T>(work: Promise<T>) => Promise<T>;

const never = () => new Promise<never>(() => {});

/**
 * Make one per sequence, as a store's field. A run is `run(async (step) => …)`,
 * and every await inside it goes through `step`: an await that doesn't would
 * resume a run that has been overtaken.
 *
 *     #refreshes = new Web3Sequence();
 *
 *     refresh(account) {
 *       void this.#refreshes.run(async (step) => {
 *         const initiatives = await step(this.#initiatives.freshValue(account));
 *         await step(this.#states.freshValue(initiatives.map((i) => i.address)));
 *       });
 *     }
 */
export class Web3Sequence {
	/** The latest run is in progress: one that was overtaken or stopped doesn't count */
	running = $state(false);
	#latest = 0;
	// Hands the caller of the run in progress on to the run that overtakes it
	#overtake: ((next: Promise<void>) => void) | undefined;

	/**
	 * Run `steps` as the latest run; one in progress is overtaken. Its `step`
	 * hands back what the work brought, or throws its failure, while this run
	 * is the latest, and once it is not never settles: nothing after it runs,
	 * not a catch, not a finally. Resolves once the latest run has ended, so a
	 * caller that awaits it sees a run that began no earlier than its own, and
	 * rejects with what the latest run threw.
	 */
	run(steps: (step: Step) => Promise<void>): Promise<void> {
		const id = ++this.#latest;
		this.running = true;
		const step: Step = (work) =>
			work.then(
				(value) => (id === this.#latest ? value : never()),
				(error: unknown) => (id === this.#latest ? Promise.reject(error) : never())
			);
		const own = steps(step).finally(() => {
			if (id === this.#latest) this.running = false;
		});
		let overtaken!: (next: Promise<void>) => void;
		const ended = Promise.race([own, new Promise<void>((resolve) => (overtaken = resolve))]);
		this.#overtake?.(ended);
		this.#overtake = overtaken;
		return ended;
	}

	/** End the run in progress without starting another (a store's clear): its caller resolves at once */
	stop(): void {
		this.#latest++;
		this.running = false;
		this.#overtake?.(Promise.resolve());
		this.#overtake = undefined;
	}
}

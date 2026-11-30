// What a transaction changed, and who has to read it again. A flow names the
// kinds of data it changes (its `invalidates`, in defineFlow); whatever holds
// that kind of data registers a refresh for it, and `invalidate` runs them,
// so no page lists the refreshes of the flows it starts, and none can leave
// the pre-transaction figure on screen by forgetting one.

import { config } from './config.js';

/** A kind of data that a transaction can change */
export const DATA_TAGS = [
	/** The wallet's token balances */
	'balances',
	/** The connected account's loans: their figures, and what they are owed */
	'loans',
	/** Figures of a whole branch: stability pool deposits, debt, TCR, trove counts */
	'branches',
	/** The account's stability pool deposits */
	'earn',
	/** The account's LQTY stake, its votes, and the rewards and bribes it can claim */
	'stake',
	/** The account's sBOLD position and the vault's figures */
	'sbold',
	/** The account's positions on V2-Legacy */
	'legacy',
	/**
	 * The terms a quote-bound step is built from: the leverage forms' swap
	 * quotes, the redemption's simulation, a shut-down branch's redeemable
	 * troves. No flow of the app changes them: the market does, and a step
	 * built from them that reverts in its simulation says it has. What holds
	 * them is a `quoteBound` Web3Value, which drops them at once, so the
	 * modal's "Start again" finds fresh ones
	 */
	'quotes'
] as const;

export type DataTag = (typeof DATA_TAGS)[number];

type Hook = () => unknown;

const refreshers = new Map<DataTag, Set<Hook>>();

// How many invalidations have begun. A read that began at a lower count
// began before a transaction landed, and can't show what it changed
let invalidations = 0;

/**
 * The number of invalidations so far: a read notes it when it begins, and
 * one noted lower than this began before the latest transaction landed.
 */
export function invalidationCount(): number {
	return invalidations;
}

/**
 * Read again when any of `tags` is invalidated. Whatever shows the data
 * registers while it does (a component, in an `$effect`), so what nobody is
 * looking at is not read. Returns the unregister.
 */
export function onInvalidate(tags: DataTag | readonly DataTag[], refresh: Hook): () => void {
	const list = typeof tags === 'string' ? [tags] : tags;
	for (const tag of list) {
		const hooks = refreshers.get(tag) ?? new Set<Hook>();
		hooks.add(refresh);
		refreshers.set(tag, hooks);
	}
	return () => {
		for (const tag of list) refreshers.get(tag)?.delete(refresh);
	};
}

/**
 * Run every refresh registered under `tags`, once the invalidation is
 * counted (`invalidationCount`). Resolves when they have all settled; never
 * rejects, since the transaction has landed and a refresh that fails must
 * not look like a failed transaction.
 */
export async function invalidate(tags: readonly DataTag[]): Promise<void> {
	// First, so each refresh below sees every read in progress as begun before
	invalidations++;
	// One hook registered under two of the tags runs once
	const hooks = new Set(tags.flatMap((tag) => [...(refreshers.get(tag) ?? [])]));
	const settled = await Promise.allSettled([...hooks].map(async (refresh) => refresh()));
	for (const result of settled) {
		if (result.status === 'rejected')
			config.onError('Failed to refresh after a flow:', result.reason);
	}
}

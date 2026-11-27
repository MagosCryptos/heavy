// What a transaction changed, and who has to read it again. A flow names the
// kinds of data it changes (transactions/invalidations.ts); whatever holds
// that kind of data registers a refresh for it, and `invalidate` runs them.
// Each page used to list the refreshes of every flow it started, and a page
// that left one out showed the pre-transaction figure until the next poll or
// the next visit.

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
	 * The swap quotes the leverage forms hold. No flow of the app changes them:
	 * the market does, and a step built from one that reverts in its simulation
	 * says it has, so the modal's "Start again" finds a fresh one
	 */
	'quotes'
] as const;

export type DataTag = (typeof DATA_TAGS)[number];

type Hook = () => unknown;

const refreshers = new Map<DataTag, Set<Hook>>();
const forgetters = new Map<DataTag, Set<Hook>>();

function add(registry: Map<DataTag, Set<Hook>>, tags: DataTag | readonly DataTag[], hook: Hook) {
	const list = typeof tags === 'string' ? [tags] : tags;
	for (const tag of list) {
		const hooks = registry.get(tag) ?? new Set<Hook>();
		hooks.add(hook);
		registry.set(tag, hooks);
	}
	return () => {
		for (const tag of list) registry.get(tag)?.delete(hook);
	};
}

/**
 * Read again when any of `tags` is invalidated. Whatever shows the data
 * registers while it does (a component, in an `$effect`), so what nobody is
 * looking at is not read. Returns the unregister.
 */
export function onInvalidate(tags: DataTag | readonly DataTag[], refresh: Hook): () => void {
	return add(refreshers, tags, refresh);
}

/**
 * Drop what a shared read holds, before any refresh of `tags` starts: a read
 * already in progress began before the transaction landed, and a refresh that
 * joined it would be handed the figures from before.
 */
export function beforeInvalidate(tags: DataTag | readonly DataTag[], forget: Hook): () => void {
	return add(forgetters, tags, forget);
}

function collect(registry: Map<DataTag, Set<Hook>>, tags: readonly DataTag[]): Hook[] {
	// One hook registered under two of the tags runs once
	return [...new Set(tags.flatMap((tag) => [...(registry.get(tag) ?? [])]))];
}

/**
 * Run every refresh registered under `tags`. Resolves when they have all
 * settled; never rejects, since the transaction has landed and a refresh that
 * fails must not look like a failed transaction.
 */
export async function invalidate(tags: readonly DataTag[]): Promise<void> {
	for (const forget of collect(forgetters, tags)) {
		try {
			forget();
		} catch (error) {
			console.error('Failed to drop a shared read:', error);
		}
	}
	const settled = await Promise.allSettled(
		collect(refreshers, tags).map(async (refresh) => refresh())
	);
	for (const result of settled) {
		if (result.status === 'rejected')
			console.error('Failed to refresh after a flow:', result.reason);
	}
}

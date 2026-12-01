// What a transaction changed, and who has to read it again. Whatever sends a
// transaction says so once it lands (`invalidate`), with the kinds of data it
// changed, in the app's own words (tags). Every value shown is read again,
// unless it named the tags that change it (a read too costly to repeat after
// each transaction): that one is read again only after one of them. So no
// page lists the refreshes of the transactions it starts, and none can leave
// the pre-transaction figure on screen by forgetting one.

import { config } from './config.js';

/**
 * Where the app says what its tags are, by declaring them on this interface
 * from a file of its own:
 *
 *     declare module '#lib/web3state/index.js' {
 *       interface Register { tag: 'balances' | 'loans' | 'stake' }
 *     }
 *
 * Every tag is then checked against them, where it is named and where it is
 * invalidated. The layer names none itself.
 */
export interface Register {}

/** A kind of data, in the app's own words (Register); any string until the app has said which */
export type Tag = Register extends { tag: infer Named extends string } ? Named : string;

type Hook = () => unknown;

// Read again after any transaction: what named no tag
const afterAny = new Set<Hook>();
// Read again after a transaction that changes the tag
const afterTagged = new Map<Tag, Set<Hook>>();
// Dropped when the tag's terms no longer hold
const whenDropped = new Map<Tag, Set<Hook>>();

// How many invalidations have begun. A read that began at a lower count
// began before a transaction landed, and can't show what it changed
let invalidations = 0;
// The count at the latest invalidation that named each tag, and at the latest
// that named none (what changed was not known)
const lastNamed = new Map<Tag, number>();
let lastUnknown = 0;

/**
 * The number of invalidations so far: a read notes it when it begins, and
 * one noted lower than this began before the latest transaction landed. With
 * `tags` (what a value is `invalidatedBy`), the count at the latest
 * invalidation that changed one of them: one that named another tag is not
 * counted, one that named none is, and with an empty list none is (0).
 */
export function invalidationCount(tags?: Tag | readonly Tag[]): number {
	if (tags === undefined) return invalidations;
	const named = typeof tags === 'string' ? [tags] : tags;
	return Math.max(0, ...named.map((tag) => Math.max(lastUnknown, lastNamed.get(tag) ?? 0)));
}

function register(hooks: Map<Tag, Set<Hook>>, tags: readonly Tag[], hook: Hook): () => void {
	for (const tag of tags) {
		const under = hooks.get(tag) ?? new Set<Hook>();
		under.add(hook);
		hooks.set(tag, under);
	}
	return () => {
		for (const tag of tags) hooks.get(tag)?.delete(hook);
	};
}

/**
 * Read again when any of `tags` is invalidated, or, with none named
 * (undefined), at every invalidation; an empty list is read again at none.
 * Whatever shows the data registers while it does, so what nobody is looking
 * at is not read. Returns the unregister.
 */
export function onInvalidate(tags: Tag | readonly Tag[] | undefined, refresh: Hook): () => void {
	if (tags === undefined) {
		afterAny.add(refresh);
		return () => void afterAny.delete(refresh);
	}
	return register(afterTagged, typeof tags === 'string' ? [tags] : tags, refresh);
}

/**
 * A transaction landed that changed `tags`: runs every refresh registered
 * under one of them, and every one registered under none, once the
 * invalidation is counted (`invalidationCount`). With no tags given, what
 * changed is not known (a transaction sent from elsewhere landed), and every
 * refresh runs. Resolves when they have all settled; never rejects, since
 * the transaction has landed and a refresh that fails must not look like a
 * failed transaction.
 */
export async function invalidate(tags?: readonly Tag[]): Promise<void> {
	// First, so each refresh below sees every read in progress as begun before
	invalidations++;
	if (tags) for (const tag of tags) lastNamed.set(tag, invalidations);
	else lastUnknown = invalidations;
	const named = tags ?? [...afterTagged.keys()];
	// One hook registered under two of the tags runs once
	const hooks = new Set([
		...afterAny,
		...named.flatMap((tag) => [...(afterTagged.get(tag) ?? [])])
	]);
	const settled = await Promise.allSettled([...hooks].map(async (refresh) => refresh()));
	for (const result of settled) {
		if (result.status === 'rejected')
			config.onError('Failed to refresh after a transaction:', result.reason);
	}
}

/**
 * Drop what it holds when `tag` is dropped (`drop`), while it is shown.
 * Returns the unregister.
 */
export function onDrop(tag: Tag, forget: Hook): () => void {
	return register(whenDropped, [tag], forget);
}

/**
 * What is held under `tags` no longer holds, though no transaction changed
 * it: a quote the market has moved away from. Every value that named one of
 * them (`droppedBy`) shows nothing from now and is read again; the rest are
 * left as they are. Nothing is waited for.
 */
export function drop(tags: readonly Tag[]): void {
	const hooks = new Set(tags.flatMap((tag) => [...(whenDropped.get(tag) ?? [])]));
	for (const forget of hooks) {
		try {
			forget();
		} catch (error) {
			config.onError('Failed to drop a value:', error);
		}
	}
}

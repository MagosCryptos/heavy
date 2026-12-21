// An equal value read again keeps the object already held, so whatever shows
// it re-renders nothing: a poll that brings nothing new changes nothing.

function isPlain(value: unknown): value is Record<string, unknown> {
	if (typeof value !== 'object' || value === null) return false;
	const prototype = Object.getPrototypeOf(value);
	return prototype === Object.prototype || prototype === null;
}

/**
 * `next`, with every list and plain object of it that equals the one in the
 * same place in `held` replaced by that one: `held` itself when all of it is
 * equal. Anything else (a bigint, a Date, a class) is the same only when it
 * is the same value or object. One that can't be gone through (it holds
 * itself, and there is no end to it; a getter of its throws) is `next` as it
 * came: a value was read, whatever can be said of it.
 */
export function shareEqual<T>(held: unknown, next: T): T {
	try {
		return shared(held, next);
	} catch {
		return next;
	}
}

function shared<T>(held: unknown, next: T): T {
	if (held === next) return next;
	const lists = Array.isArray(held) && Array.isArray(next);
	if (!lists && !(isPlain(held) && isPlain(next))) return next;
	const before = held as Record<string, unknown>;
	const after = next as Record<string, unknown>;
	const names = Object.keys(after);
	const copy: Record<string, unknown> = lists ? ([] as unknown as Record<string, unknown>) : {};
	let same = 0;
	for (const name of names) {
		const part = Object.hasOwn(before, name) ? shared(before[name], after[name]) : after[name];
		copy[name] = part;
		if (Object.hasOwn(before, name) && part === before[name]) same++;
	}
	return Object.keys(before).length === names.length && same === names.length
		? (held as T)
		: (copy as T);
}

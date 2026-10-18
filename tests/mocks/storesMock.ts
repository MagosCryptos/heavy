import type * as stores from '#lib/stores/index.js';

// What `vi.fn()` is typed as (`ReturnType<typeof vi.fn>`) isn't assignable to
// any function type, so a function member takes any function
type Callable = Function;

type DeepPartial<T> = T extends (...args: never[]) => unknown
	? Callable
	: T extends object
		? { [Member in keyof T]?: DeepPartial<T[Member]> }
		: T;

/**
 * What a test hands `vi.doMock('#lib/stores/index.js', …)`: the stores it
 * stands in for, each with only the members, and the parts of a member, that
 * the page under test reads. A member the store doesn't have, or of another
 * type, fails `bun run check`; written as a plain object, a typo or a renamed
 * member mocked nothing and the test still ran.
 */
export type StoresMock = { [Store in keyof typeof stores]?: DeepPartial<(typeof stores)[Store]> };

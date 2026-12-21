// The garbage collector, run by hand, so a test can say what was let go of
// (held in a WeakRef, or gone from a map that holds it weakly). Node's own
// modules, loaded as heads.test.ts loads `ws`: the tests are typed without
// Node's declarations.

const { createRequire } = (await import('module')) as unknown as {
	createRequire(url: string): (id: string) => unknown;
};
const node = createRequire(import.meta.url);
(node('node:v8') as { setFlagsFromString(flags: string): void }).setFlagsFromString('--expose-gc');
const collectNow = (node('node:vm') as { runInNewContext(code: string): unknown }).runInNewContext(
	'gc'
) as () => void;

/**
 * Collects what nothing holds any more, or most of it: a test waits for the
 * rest (`vi.waitFor`), collecting again. Waits for the turn to end, so with
 * `setTimeout` as it is, not faked
 */
export async function collect(): Promise<void> {
	// What a turn read from a weak reference is kept until the turn ends
	await new Promise((resolve) => setTimeout(resolve, 0));
	collectNow();
	await new Promise((resolve) => setTimeout(resolve, 0));
}

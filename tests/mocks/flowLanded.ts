// What txContext does when a flow succeeds, for a route test that replaces
// txContext.startFlow: invalidate the kinds of data the flow changes, then
// run the page's onSuccess with the promise of those refreshes. Imports the
// registry when it is called, so it reaches the one the mounted page registered
// with (the route tests reset the modules before each test).

import type { DataTag } from '#lib/utils/reactive/invalidation.js';

type StartFlowCall = readonly [
	request: { flowId: string },
	definition?: { invalidates?: readonly DataTag[] },
	options?: { onSuccess?: (refreshed: Promise<void>) => unknown }
];

/** `call` is a startFlow mock's recorded arguments: `mockStartFlow.mock.calls[0]` */
export async function landFlow(call: readonly unknown[] | undefined): Promise<void> {
	if (!call) throw new Error('No flow was started');
	const [, definition, options] = call as unknown as StartFlowCall;
	const { invalidate } = await import('#lib/utils/reactive/invalidation.js');
	if (!definition?.invalidates) throw new Error('The flow started names no invalidates');
	const refreshed = invalidate(definition.invalidates);
	await options?.onSuccess?.(refreshed);
	await refreshed;
}

// What txContext does when a flow succeeds, for a route test that replaces
// txContext.startFlow: invalidate the kinds of data the flow changes, then
// run the page's onSuccess with the promise of those refreshes. Imports the
// registry when it is called, so it reaches the one the mounted page registered
// with (the route tests reset the modules before each test).

type StartFlowCall = readonly [
	request: { flowId: string },
	definition?: unknown,
	options?: { onSuccess?: (refreshed: Promise<void>) => unknown }
];

/** `call` is a startFlow mock's recorded arguments: `mockStartFlow.mock.calls[0]` */
export async function landFlow(call: readonly unknown[] | undefined): Promise<void> {
	if (!call) throw new Error('No flow was started');
	const [request, , options] = call as unknown as StartFlowCall;
	const { invalidate } = await import('#lib/utils/invalidation.js');
	const { invalidationsFor } = await import('#lib/transactions/invalidations.js');
	const refreshed = invalidate(invalidationsFor(request.flowId));
	await options?.onSuccess?.(refreshed);
	await refreshed;
}

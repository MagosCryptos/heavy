// The read RPCs, the configured one and the one behind it. viem's `fallback`
// starts each request at the first of its list, whatever became of the one
// before, so an RPC that hangs (it takes a request and never answers) costs
// every request the whole timeout for as long as it does.

import { fallback, TimeoutError, type Transport } from 'viem';

/** How long an RPC that hung is asked last before it is asked whether it answers again */
const ASK_AGAIN_MS = 60_000;

/**
 * viem's `fallback([configured, behind])`, which asks `configured` last from
 * the request after one it left unanswered for the whole timeout. Once a
 * minute it is then asked beside a request, which waits for `behind` alone,
 * and it is first again as soon as it has answered. An RPC that fails at once
 * (no connection, a refusal) costs no wait, and is asked first each time.
 */
export function readFallback(configured: Transport, behind: Transport): Transport {
	// When `configured` last hung, or was last asked since; null while it answers
	let hungAt: number | null = null;

	const watched: Transport = (params) => {
		const inner = configured(params);
		return {
			...inner,
			request: (async (args: never, options: never) => {
				try {
					const answer = await inner.request(args, options);
					hungAt = null;
					return answer;
				} catch (error) {
					if (error instanceof TimeoutError) hungAt = Date.now();
					throw error;
				}
			}) as typeof inner.request
		};
	};

	return (params) => {
		const inOrder = fallback([watched, behind])(params);
		const turned = fallback([behind, watched])(params);
		const alone = watched({ ...params, retryCount: 0 });
		return {
			...inOrder,
			request: ((args: never, options: never) => {
				if (hungAt === null) return inOrder.request(args, options);
				if (Date.now() - hungAt >= ASK_AGAIN_MS) {
					hungAt = Date.now();
					alone.request(args, options).catch(() => {});
				}
				return turned.request(args, options);
			}) as typeof inOrder.request
		};
	};
}

// Whether the last subgraph query failed. The client reports here, and the
// subgraph health state object (state/sources/subgraphHealth) mirrors it for the
// banner, so the data layer doesn't import a state object. A listener that
// subscribes late is told at once when the subgraph is down.

type Listener = (down: boolean) => void;

let down = false;
const listeners = new Set<Listener>();

function publish(isDown: boolean): void {
	down = isDown;
	for (const listener of listeners) listener(isDown);
}

/** A query failed, or the subgraph isn't configured */
export function reportSubgraphDown(): void {
	publish(true);
}

/** A query worked */
export function reportSubgraphOk(): void {
	publish(false);
}

/** Calls `listener` with each change, and now if the subgraph is down. Returns the unsubscribe. */
export function subscribeSubgraphStatus(listener: Listener): () => void {
	listeners.add(listener);
	if (down) listener(true);
	return () => {
		listeners.delete(listener);
	};
}

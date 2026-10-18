// What the last subgraph query told us. The client reports here, and the
// subgraph health store (stores/subgraphHealth) mirrors it for the banner, so
// the data layer doesn't import a store. A listener that subscribes late is
// told the current error at once.

type Listener = (error: string | null) => void;

let current: string | null = null;
const listeners = new Set<Listener>();

function publish(error: string | null): void {
	current = error;
	for (const listener of listeners) listener(error);
}

/** A query failed, or the subgraph isn't configured */
export function reportSubgraphError(message: string): void {
	publish(message);
}

/** A query worked */
export function reportSubgraphOk(): void {
	publish(null);
}

/** Calls `listener` with each change, and now if there is an error. Returns the unsubscribe. */
export function subscribeSubgraphStatus(listener: Listener): () => void {
	listeners.add(listener);
	if (current !== null) listener(current);
	return () => {
		listeners.delete(listener);
	};
}

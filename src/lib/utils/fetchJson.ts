// JSON from an external endpoint (the Liquity API, known delegates and
// initiatives). A plain fetch has no timeout, so a hung request left its
// spinner up for good, and a 404 or 500 page reached response.json().

export const FETCH_TIMEOUT_MS = 10_000;

export interface FetchJsonOptions<T> {
	timeoutMs?: number;
	/** Checks the parsed body and returns it typed; throws if it doesn't fit */
	validate?: (data: unknown) => T;
}

/** Fetch and parse JSON, failing on a timeout, an HTTP error or a body `validate` rejects */
export async function fetchJson<T = unknown>(
	url: string,
	{ timeoutMs = FETCH_TIMEOUT_MS, validate }: FetchJsonOptions<T> = {}
): Promise<T> {
	const response = await fetch(url, { signal: AbortSignal.timeout(timeoutMs) });
	if (!response.ok) {
		throw new Error(`HTTP ${response.status}`);
	}
	const data: unknown = await response.json();
	return validate ? validate(data) : (data as T);
}

/** A validate hook for a JSON object keyed by strings */
export function expectRecord(data: unknown): Record<string, unknown> {
	if (typeof data !== 'object' || data === null || Array.isArray(data)) {
		throw new Error('Expected a JSON object');
	}
	return data as Record<string, unknown>;
}

/** A validate hook for a JSON array */
export function expectArray(data: unknown): unknown[] {
	if (!Array.isArray(data)) {
		throw new Error('Expected a JSON array');
	}
	return data;
}

// JSON from an external endpoint (the Liquity API, known delegates and
// initiatives). A plain fetch has no timeout, so a hung request left its
// spinner up for good, and a 404 or 500 page reached response.json().

import { NETWORK_TIMEOUT_MS } from './timing.js';

/** Fetch and parse JSON, failing on a timeout, an HTTP error or a body `validate` rejects */
export async function fetchJson<T = unknown>(
	url: string,
	{
		validate
	}: {
		/** Checks the parsed body and returns it typed; throws if it doesn't fit */
		validate?: (data: unknown) => T;
	} = {}
): Promise<T> {
	const response = await fetch(url, { signal: AbortSignal.timeout(NETWORK_TIMEOUT_MS) });
	if (!response.ok) {
		throw new Error(`HTTP ${response.status}`);
	}
	const data: unknown = await response.json();
	return validate ? validate(data) : (data as T);
}

/** Whether `data` is a JSON object (not null, not an array) */
export function isJsonObject(data: unknown): data is Record<string, unknown> {
	return typeof data === 'object' && data !== null && !Array.isArray(data);
}

/** A validate hook for a JSON object keyed by strings */
export function expectRecord(data: unknown): Record<string, unknown> {
	if (!isJsonObject(data)) {
		throw new Error('Expected a JSON object');
	}
	return data;
}

/** A validate hook for a JSON array */
export function expectArray(data: unknown): unknown[] {
	if (!Array.isArray(data)) {
		throw new Error('Expected a JSON array');
	}
	return data;
}

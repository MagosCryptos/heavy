// The Liquity governance API's initiatives.json, keyed by lowercased
// initiative address. One governance refresh asks for it from two places
// (the initiative list and the bribe check), and a vote asks again for its
// reset list; they share one request instead of fetching it each time.

import { LIQUITY_GOVERNANCE_URL } from '#lib/internals/web3/env.js';
import { expectRecord, fetchJson } from '#lib/utils/fetchJson.js';

interface ApiInitiative {
	isBribeInitiative?: boolean;
	bribeToken?: string;
}

const SHARE_FOR_MS = 30_000;

let shared: { at: number; request: Promise<Record<string, ApiInitiative>> } | null = null;

export function fetchApiInitiatives(): Promise<Record<string, ApiInitiative>> {
	if (!LIQUITY_GOVERNANCE_URL) {
		return Promise.reject(new Error('Governance API not configured'));
	}
	const now = Date.now();
	if (shared && now - shared.at < SHARE_FOR_MS) return shared.request;

	const request = fetchJson(`${LIQUITY_GOVERNANCE_URL}/initiatives.json`, {
		validate: (data) => expectRecord(data) as Record<string, ApiInitiative>
	});
	shared = { at: now, request };
	// A failed request isn't shared, so the next caller tries again
	request.catch(() => {
		if (shared?.request === request) shared = null;
	});
	return request;
}

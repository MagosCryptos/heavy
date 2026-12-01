// The Liquity governance API's initiatives.json, keyed by lowercased
// initiative address. One governance refresh asks for it from two places
// (the initiative list and the bribe check), and a vote asks again for its
// reset list; they share one request instead of fetching it each time, as
// every request is shared by what it asks for a block (the web3state layer).

import { LIQUITY_GOVERNANCE_URL } from '#lib/internals/web3/env.js';
import { sharedRequest } from '#lib/web3state/index.js';
import { expectRecord, fetchJson } from '#lib/utils/fetchJson.js';

interface ApiInitiative {
	isBribeInitiative?: boolean;
	bribeToken?: string;
}

export function fetchApiInitiatives(): Promise<Record<string, ApiInitiative>> {
	if (!LIQUITY_GOVERNANCE_URL) {
		return Promise.reject(new Error('Governance API not configured'));
	}
	const url = `${LIQUITY_GOVERNANCE_URL}/initiatives.json`;
	return sharedRequest(['api', url], () =>
		fetchJson(url, { validate: (data) => expectRecord(data) as Record<string, ApiInitiative> })
	);
}

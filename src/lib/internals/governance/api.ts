// The Liquity governance API's files that more than one reader asks for at
// once. They share one request instead of fetching a file each time, as every
// request is shared by what it asks for a block (the web3state layer).

import { LIQUITY_GOVERNANCE_URL } from '#lib/internals/web3/env.js';
import { sharedRequest } from '#lib/web3state/index.js';
import { expectRecord, fetchJson } from '#lib/utils/fetchJson.js';

interface ApiInitiative {
	isBribeInitiative?: boolean;
	bribeToken?: string;
}

function fetchShared<T>(file: string, validate: (data: unknown) => T): Promise<T> {
	if (!LIQUITY_GOVERNANCE_URL) {
		return Promise.reject(new Error('Governance API not configured'));
	}
	const url = `${LIQUITY_GOVERNANCE_URL}/${file}`;
	return sharedRequest(['api', url], () => fetchJson(url, { validate }));
}

/** Every initiative there is, registered or not, keyed by lowercased address: a governance refresh asks from two places (the list and the bribe check), and a vote again for its reset list */
export function fetchApiInitiatives(): Promise<Record<string, ApiInitiative>> {
	return fetchShared(
		'initiatives.json',
		(data) => expectRecord(data) as Record<string, ApiInitiative>
	);
}

/** The last epoch the API's allocation histories cover: a weekly job writes them, an hour or more after an epoch ends */
export function fetchLatestCompletedEpoch(): Promise<number> {
	return fetchShared('latest_completed_epoch.json', (data) => {
		if (!Number.isSafeInteger(data)) throw new Error('Expected an epoch');
		return data as number;
	});
}

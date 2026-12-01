// Partner vaults with airdrop rewards for BOLD depositors, from a list the
// Liquity API publishes (upstream's AirdropVaultsDrawer). The list is
// external JSON: an entry whose link isn't https is dropped, and an icon is
// kept only on the list's own origin, the one the page's CSP lets images
// load from (src/config/csp.ts).

import { AIRDROP_VAULTS_URL } from '#lib/internals/web3/env.js';
import { expectArray, fetchJson } from '#lib/utils/fetchJson.js';
import { httpsUrl } from '#lib/utils/safeUrl.js';

export interface AirdropVault {
	name: string;
	link: string;
	/** An absolute URL on the list's origin, or null */
	icon: string | null;
}

export function isAirdropVaultsEnabled(): boolean {
	return AIRDROP_VAULTS_URL !== '';
}

/** The vaults in a list fetched from `listUrl`, less the entries that don't fit */
export function parseAirdropVaults(data: unknown, listUrl: string): AirdropVault[] {
	const origin = new URL(listUrl).origin;
	const vaults: AirdropVault[] = [];
	for (const entry of expectArray(data)) {
		if (typeof entry !== 'object' || entry === null) continue;
		const { name, link, icon } = entry as Record<string, unknown>;
		const href = httpsUrl(link);
		if (typeof name !== 'string' || !name.trim() || !href) continue;
		vaults.push({ name: name.trim(), link: href, icon: iconUrl(icon, listUrl, origin) });
	}
	return vaults;
}

// A relative icon resolves against the list's URL
function iconUrl(icon: unknown, listUrl: string, origin: string): string | null {
	if (typeof icon !== 'string' || !icon) return null;
	try {
		const url = new URL(icon, listUrl);
		return url.origin === origin ? url.href : null;
	} catch {
		return null;
	}
}

export function fetchAirdropVaults(url = AIRDROP_VAULTS_URL): Promise<AirdropVault[]> {
	return fetchJson(url, { validate: (data) => parseAirdropVaults(data, url) });
}

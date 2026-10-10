// External explorer links for troves and addresses

import type { Address } from '#lib/types/index.js';
import { CHAIN_CONFIG } from '#lib/web3/env.js';

/** The chain's block explorer page for a token or account */
export function getAddressExplorerUrl(address: Address): string {
	const base = CHAIN_CONFIG.blockExplorer?.url ?? 'https://etherscan.io';
	return `${base.replace(/\/$/, '')}/address/${address}`;
}

// Explorer configurations
export const TROVE_EXPLORERS = {
	defiExplore: {
		name: 'DefiExplore',
		baseUrl: 'https://liquityv2.defiexplore.com',
		getOwnerUrl: (address: Address) =>
			`https://liquityv2.defiexplore.com/owner/${address.toLowerCase()}`
	},
	rails: {
		name: 'Rails Finance',
		baseUrl: 'https://rails.finance',
		getTrovesUrl: (address: Address) =>
			`https://rails.finance/troves?ownerAddress=${address.toLowerCase()}`
	}
} as const;

export type ExplorerType = keyof typeof TROVE_EXPLORERS;

/**
 * Get trove explorer URL for an owner address
 */
export function getTroveExplorerUrl(
	address: Address,
	explorer: ExplorerType = 'defiExplore'
): string {
	if (explorer === 'defiExplore') {
		return TROVE_EXPLORERS.defiExplore.getOwnerUrl(address);
	}
	return TROVE_EXPLORERS.rails.getTrovesUrl(address);
}

/**
 * Get all trove explorer links for an address
 */
export function getAllTroveExplorerLinks(address: Address): Array<{
	name: string;
	url: string;
}> {
	return [
		{
			name: TROVE_EXPLORERS.defiExplore.name,
			url: TROVE_EXPLORERS.defiExplore.getOwnerUrl(address)
		},
		{
			name: TROVE_EXPLORERS.rails.name,
			url: TROVE_EXPLORERS.rails.getTrovesUrl(address)
		}
	];
}

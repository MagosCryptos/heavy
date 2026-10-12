// External explorer links for troves and addresses

import type { Address, BranchId } from '#lib/types/index.js';
import { CHAIN_CONFIG, getBranch } from '#lib/web3/env.js';

function explorerBase(): string {
	return (CHAIN_CONFIG.blockExplorer?.url ?? 'https://etherscan.io').replace(/\/$/, '');
}

/** The chain's block explorer page for a token or account */
export function getAddressExplorerUrl(address: Address): string {
	return `${explorerBase()}/address/${address}`;
}

/** The chain's block explorer page for a trove's NFT, as upstream links it */
export function getTroveNftExplorerUrl(branchId: BranchId, troveId: string | bigint): string {
	return `${explorerBase()}/nft/${getBranch(branchId).contracts.TROVE_NFT}/${BigInt(troveId)}`;
}

/** The chain's block explorer page for a transaction */
export function getTxExplorerUrl(hash: `0x${string}`): string {
	return `${explorerBase()}/tx/${hash}`;
}

// EIP-3770 short names the Safe app uses for the chains it serves here
const SAFE_CHAIN_PREFIXES: Record<number, string> = { 1: 'eth', 11155111: 'sep' };

/**
 * The Safe app's page for a queued proposal, where its co-signers sign it;
 * null on a chain the app has no prefix for. Upstream builds the same URL
 * (TransactionStatus.tsx) with the Sepolia prefix hardcoded.
 */
export function getSafeTxUrl(safe: Address, safeTxHash: `0x${string}`): string | null {
	const prefix = SAFE_CHAIN_PREFIXES[CHAIN_CONFIG.id];
	if (!prefix) return null;
	return `https://app.safe.global/transactions/tx?id=multisig_${safe}_${safeTxHash}&safe=${prefix}:${safe}`;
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

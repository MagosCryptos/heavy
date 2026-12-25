// How the head of a chain is asked for: of the RPC, now, through the config
// the layer was told (`configure({ wagmi })`). The one place it is asked, for
// a call made where no pin is held and for the block clock where no head is
// pushed (`position.ts`).
//
// Until 2026-12-24 each call handed the position its own way of asking, with
// the config it was called with, and the block clock borrowed the last one:
// before any call was made it could ask for no head, and beat for no block.

import { wagmiGetBlock } from './sharedPackages.js';
import { wagmiConfig } from './config.js';
import type { Block } from './position.js';
import { Web3ReadError } from './web3ReadError.js';

/** The head of `chainId` as the RPC has it now. Rejects before the layer is told a config */
export async function headOf(chainId: number): Promise<Block> {
	const head = await wagmiGetBlock(wagmiConfig(), { chainId, blockTag: 'latest' } as Parameters<
		typeof wagmiGetBlock
	>[1]);
	// The latest block has both; one still being built has neither
	if (head.number === null || head.hash === null)
		throw new Web3ReadError('headNotABlock', 'The head is not a block yet');
	return { number: head.number, hash: head.hash };
}

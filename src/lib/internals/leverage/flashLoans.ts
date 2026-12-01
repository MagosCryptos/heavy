// What the zappers can flash-loan. Each of their flash loans (opening a
// leveraged position, levering up or down, closing from collateral) borrows
// the branch's collateral from Balancer's vault, which lends what it holds and
// no more: a loan one wei over its balance reverts with BAL#528 (checked live
// on 2026-11-27, when the vault held 2.16 rETH).

import { readContract } from '#lib/web3state/index.js';
import { wagmiConfig, getBranchContract } from '#lib/internals/web3/index.js';
import type { BranchId } from '#lib/types/index.js';

// A private constant of the zappers' flash-loan provider, with no getter
// (submodules/bold/contracts/src/Zappers/Modules/FlashLoans/BalancerFlashLoan.sol)
const BALANCER_VAULT = '0xBA12222222228d8Ba445958a75a0704d566BF2C8';

/** The flash loan asks for more of the collateral than Balancer's vault holds */
export class FlashLoanTooLargeError extends Error {
	/** What the vault holds, which is the most it can lend */
	readonly available: bigint;

	constructor(available: bigint) {
		super('Balancer, which lends the collateral, holds less of it than this flash loan asks for.');
		this.name = 'FlashLoanTooLargeError';
		this.available = available;
	}
}

/** Throws FlashLoanTooLargeError when Balancer can't lend `amount` of the branch's collateral */
export async function assertFlashLoanable(branchId: BranchId, amount: bigint): Promise<void> {
	const available = await readContract(wagmiConfig, {
		...getBranchContract(branchId, 'CollToken'),
		functionName: 'balanceOf',
		args: [BALANCER_VAULT]
	});
	if (amount > available) throw new FlashLoanTooLargeError(available);
}

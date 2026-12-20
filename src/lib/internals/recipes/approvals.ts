// Token approvals for ERC20 tokens

import { readContract, writeContract, type Web3FlowStepOptions } from '#lib/web3state/index.js';
import { erc20Abi } from 'viem';
import { wagmiConfig } from '#lib/internals/web3/index.js';
import type { Address } from '#lib/types/index.js';

/**
 * The step that approves `spender` for exactly `amount` of `token`, or no
 * step when the allowance already covers it. Every approval in the app is for
 * the exact amount the next step spends, as upstream does, never unlimited;
 * a close through a zapper can't know that amount (`closeApprovalAmount`).
 *
 * The step submits only — it must not wait for the receipt. The transaction
 * context is the single owner of receipt handling, and it does two things a
 * step cannot: it resolves a Safe proposal hash through waitForSafeTransaction
 * before waiting (under a Safe, the write returns a safeTxHash, not a mined
 * hash, so waiting on it here hangs), and it checks the receipt status (viem
 * resolves rather than throws on a mined revert). The context already awaits
 * each step's receipt before advancing, so step ordering is unchanged.
 */
export async function approvalSteps({
	id,
	label,
	token,
	account,
	spender,
	amount
}: {
	id: string;
	label: string;
	token: Address;
	account: Address;
	spender: Address;
	amount: bigint;
}): Promise<Web3FlowStepOptions[]> {
	const allowance = await readContract(wagmiConfig, {
		address: token,
		abi: erc20Abi,
		functionName: 'allowance',
		args: [account, spender]
	});
	if (allowance >= amount) return [];

	return [
		{
			id,
			label,
			// An allowance is nothing a value names: the costly reads wait for
			// the step that spends it
			invalidates: [],
			send: () =>
				writeContract({
					address: token,
					abi: erc20Abi,
					account,
					functionName: 'approve',
					args: [spender, amount]
				})
		}
	];
}

/**
 * What a close through a zapper approves it for, the one approval that is not
 * the exact amount: the zapper pulls the whole debt as of the block the close
 * lands in, which nobody knows when the approval is signed, so it is the debt
 * read plus 10%, as upstream approves. Minutes of interest need far less; the
 * room is for an account whose transactions are carried out later (a
 * multisig's), which a debt at 10% a year takes a year to outgrow. What the
 * close leaves of the allowance only the account itself can have spent: the
 * zapper pulls from whoever calls it (`docs/decisions.md`).
 */
export function closeApprovalAmount(debt: bigint): bigint {
	return debt + debt / 10n;
}

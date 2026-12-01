// Token approvals for ERC20 tokens

import { readContract } from '#lib/web3state/index.js';
import { erc20Abi } from 'viem';
import { wagmiConfig } from '#lib/internals/web3/index.js';
import type { Address } from '#lib/types/index.js';
import { sendChecked } from './write.js';
import type { Web3FlowStepOptions } from '#lib/web3state/index.js';

/**
 * The step that approves `spender` for exactly `amount` of `token`, or no
 * step when the allowance already covers it. Every approval in the app is for
 * the exact amount the next step spends, as upstream does, never unlimited.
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
				sendChecked({
					address: token,
					abi: erc20Abi,
					account,
					functionName: 'approve',
					args: [spender, amount]
				})
		}
	];
}

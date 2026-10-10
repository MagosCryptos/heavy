// Token approval utilities for ERC20 tokens

import { readContract } from '@wagmi/core';
import {
	wagmiConfig,
	getBranchContract,
	getProtocolContract,
	CHAIN_CONFIG
} from '#lib/web3/index.js';
import { sendChecked } from './write';
import { erc20Abi, maxUint256 } from 'viem';
import type { Address, BranchId } from '#lib/types/index.js';

/**
 * Check current allowance for a token
 */
export async function getAllowance(
	tokenAddress: Address,
	owner: Address,
	spender: Address
): Promise<bigint> {
	return readContract(wagmiConfig, {
		address: tokenAddress,
		abi: erc20Abi,
		functionName: 'allowance',
		args: [owner, spender]
	});
}

/**
 * Check if approval is needed for the specified amount
 */
export async function needsApproval(
	tokenAddress: Address,
	owner: Address,
	spender: Address,
	amount: bigint
): Promise<boolean> {
	const allowance = await getAllowance(tokenAddress, owner, spender);
	return allowance < amount;
}

/**
 * Approve token spending.
 *
 * Submits only — it must not wait for the receipt. The transaction context is
 * the single owner of receipt handling, and it does two things this function
 * cannot: it resolves a Safe proposal hash through waitForSafeTransaction
 * before waiting (under a Safe, writeContract returns a safeTxHash, not a
 * mined hash, so waiting on it here hangs), and it checks the receipt status
 * (viem resolves rather than throws on a mined revert). The context already
 * awaits each step's receipt before advancing, so step ordering is unchanged.
 *
 * @param tokenAddress - Token contract address
 * @param spender - Address to approve
 * @param amount - Amount to approve (defaults to max uint256 for infinite approval)
 * @returns Transaction hash (a safeTxHash under a Safe, resolved by the context)
 */
export async function approveToken(
	account: Address,
	tokenAddress: Address,
	spender: Address,
	amount: bigint = maxUint256
): Promise<`0x${string}`> {
	return sendChecked({
		address: tokenAddress,
		abi: erc20Abi,
		// Pinned: see assertExecutionContext in context.svelte.ts
		chainId: CHAIN_CONFIG.id,
		account,
		functionName: 'approve',
		args: [spender, amount]
	});
}

/**
 * Approve BOLD token for a specific spender
 */
export async function approveBold(
	account: Address,
	spender: Address,
	amount: bigint = maxUint256
): Promise<`0x${string}`> {
	const boldToken = getProtocolContract('BoldToken');
	return approveToken(account, boldToken.address, spender, amount);
}

/**
 * Approve collateral token for BorrowerOperations
 */
export async function approveCollateralForBorrowing(
	account: Address,
	branchId: BranchId,
	amount: bigint = maxUint256
): Promise<`0x${string}`> {
	const collToken = getBranchContract(branchId, 'CollToken');
	const borrowerOps = getBranchContract(branchId, 'BorrowerOperations');
	return approveToken(account, collToken.address, borrowerOps.address, amount);
}

/**
 * Approve BOLD for StabilityPool deposits
 */
export async function approveBoldForStabilityPool(
	account: Address,
	branchId: BranchId,
	amount: bigint = maxUint256
): Promise<`0x${string}`> {
	const boldToken = getProtocolContract('BoldToken');
	const stabilityPool = getBranchContract(branchId, 'StabilityPool');
	return approveToken(account, boldToken.address, stabilityPool.address, amount);
}

/**
 * Check if collateral approval is needed for borrowing
 */
export async function needsCollateralApproval(
	branchId: BranchId,
	owner: Address,
	amount: bigint
): Promise<boolean> {
	const collToken = getBranchContract(branchId, 'CollToken');
	const borrowerOps = getBranchContract(branchId, 'BorrowerOperations');
	return needsApproval(collToken.address, owner, borrowerOps.address, amount);
}

/**
 * Check if BOLD approval is needed for stability pool
 */
export async function needsBoldApprovalForStabilityPool(
	branchId: BranchId,
	owner: Address,
	amount: bigint
): Promise<boolean> {
	const boldToken = getProtocolContract('BoldToken');
	const stabilityPool = getBranchContract(branchId, 'StabilityPool');
	return needsApproval(boldToken.address, owner, stabilityPool.address, amount);
}

/**
 * Check if BOLD approval is needed for BorrowerOperations (repayment)
 */
export async function needsBoldApproval(
	branchId: BranchId,
	owner: Address,
	amount: bigint
): Promise<boolean> {
	const boldToken = getProtocolContract('BoldToken');
	const borrowerOps = getBranchContract(branchId, 'BorrowerOperations');
	return needsApproval(boldToken.address, owner, borrowerOps.address, amount);
}

/**
 * Approve BOLD for BorrowerOperations (repayment/close trove)
 */
export async function approveBoldForRepayment(
	account: Address,
	branchId: BranchId,
	amount: bigint = maxUint256
): Promise<`0x${string}`> {
	const boldToken = getProtocolContract('BoldToken');
	const borrowerOps = getBranchContract(branchId, 'BorrowerOperations');
	return approveToken(account, boldToken.address, borrowerOps.address, amount);
}

/**
 * Check if collateral approval is needed for the branch Leverage Zapper.
 *
 * LST opens route through the LeverageLSTZapper (which wraps the raw-ETH gas
 * compensation to WETH and pulls the LST via transferFrom), so the collateral
 * must be approved to the zapper rather than to BorrowerOperations.
 */
export async function needsCollateralApprovalForZapper(
	branchId: BranchId,
	owner: Address,
	amount: bigint
): Promise<boolean> {
	const collToken = getBranchContract(branchId, 'CollToken');
	const zapper = getBranchContract(branchId, 'LeverageLSTZapper');
	return needsApproval(collToken.address, owner, zapper.address, amount);
}

/**
 * Approve collateral token for the branch Leverage Zapper (LST opens/leverage).
 */
export async function approveCollateralForZapper(
	account: Address,
	branchId: BranchId,
	amount: bigint = maxUint256
): Promise<`0x${string}`> {
	const collToken = getBranchContract(branchId, 'CollToken');
	const zapper = getBranchContract(branchId, 'LeverageLSTZapper');
	return approveToken(account, collToken.address, zapper.address, amount);
}

/**
 * Check if BOLD approval is needed for the branch Leverage Zapper (repayment
 * routed through the zapper, e.g. an ETH deposit-and-repay adjustment).
 *
 * The zapper pulls BOLD via transferFrom, so the allowance must target the
 * zapper — a direct BorrowerOperations call burns BOLD and needs no allowance.
 */
export async function needsBoldApprovalForZapper(
	branchId: BranchId,
	owner: Address,
	amount: bigint
): Promise<boolean> {
	const boldToken = getProtocolContract('BoldToken');
	const zapper = getBranchContract(branchId, 'LeverageWETHZapper');
	return needsApproval(boldToken.address, owner, zapper.address, amount);
}

/**
 * Approve BOLD for the branch Leverage Zapper (repayment routed through it).
 */
export async function approveBoldForZapper(
	account: Address,
	branchId: BranchId,
	amount: bigint = maxUint256
): Promise<`0x${string}`> {
	const boldToken = getProtocolContract('BoldToken');
	const zapper = getBranchContract(branchId, 'LeverageWETHZapper');
	return approveToken(account, boldToken.address, zapper.address, amount);
}

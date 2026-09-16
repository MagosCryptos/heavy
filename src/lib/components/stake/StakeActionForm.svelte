<script lang="ts">
	import { AmountInput } from '$lib/components/forms';
	import { Amount, TokenAmount } from '$lib/components/display';
	import { Button, Alert } from '$lib/components/ui';
	import { wallet, governance } from '$lib/stores';
	import {
		txContext,
		getStakeLqtyFlowDefinition,
		getUnstakeLqtyFlowDefinition,
		type StakeLqtyRequest,
		type UnstakeLqtyRequest
	} from '$lib/transactions';
	import { wagmiConfig, getProtocolContract } from '$lib/web3';
	import { readContract } from '@wagmi/core';
	import type { Address } from '$lib/types';
	import { formatEther, parseEther } from 'viem';

	let { mode }: { mode: 'stake' | 'unstake' } = $props();
	const isStake = $derived(mode === 'stake');

	let amount = $state('');
	let isSubmitting = $state(false);
	// Building a flow reads on-chain preconditions (allowances, whether the
	// staking proxy exists). Those reads can fail, and startFlow rejects before
	// the tx modal ever opens — so this is the only place that failure can be
	// shown at all.
	let buildError = $state<string | null>(null);

	// User's LQTY wallet balance feeds the stake max
	let lqtyBalance = $state<bigint | null>(null);
	// Bumped after a stake/unstake so the wallet-balance effect re-fetches:
	// wallet.address is unchanged by a stake, so it can't trigger the refetch
	// on its own and 'Available Balance' would otherwise stay pre-transaction.
	let refreshNonce = $state(0);

	$effect(() => {
		if (wallet.address) {
			governance.refresh(wallet.address as Address);
		}
	});

	$effect(() => {
		void refreshNonce;
		const account = wallet.address;
		if (!account) {
			lqtyBalance = null;
			return;
		}
		let cancelled = false;
		readContract(wagmiConfig, {
			...getProtocolContract('LqtyToken'),
			functionName: 'balanceOf',
			args: [account]
		})
			.then((balance) => {
				if (!cancelled) lqtyBalance = balance as bigint;
			})
			.catch((error) => {
				console.error('Failed to fetch LQTY balance:', error);
				if (!cancelled) lqtyBalance = null;
			});
		return () => {
			cancelled = true;
		};
	});

	const stakedLqty = $derived(governance.userState?.stakedLQTY ?? 0n);
	const stakedNumber = $derived(Number(stakedLqty) / 1e18);
	const balanceNumber = $derived(lqtyBalance !== null ? Number(lqtyBalance) / 1e18 : 0);

	function parseAmount(value: string): bigint {
		try {
			return parseEther(value);
		} catch {
			return 0n;
		}
	}
	const amountBn = $derived(parseAmount(amount));
	const amountNumber = $derived(parseFloat(amount) || 0);

	const maxValue = $derived(
		isStake
			? lqtyBalance !== null
				? formatEther(lqtyBalance)
				: ''
			: stakedLqty > 0n
				? formatEther(stakedLqty)
				: ''
	);

	const isValid = $derived(
		wallet.isConnected &&
			amountBn > 0n &&
			(isStake ? lqtyBalance !== null && amountBn <= lqtyBalance : amountBn <= stakedLqty)
	);

	const newStakedNumber = $derived(
		isStake ? stakedNumber + amountNumber : Math.max(0, stakedNumber - amountNumber)
	);

	async function handleSubmit(e: Event) {
		e.preventDefault();
		if (!wallet.address || !isValid) return;

		isSubmitting = true;
		buildError = null;
		try {
			if (isStake) {
				const request: StakeLqtyRequest = {
					flowId: 'stakeLqty',
					account: wallet.address,
					amount: amountBn
				};
				await txContext.startFlow(request, getStakeLqtyFlowDefinition(request));
			} else {
				const request: UnstakeLqtyRequest = {
					flowId: 'unstakeLqty',
					account: wallet.address,
					amount: amountBn
				};
				await txContext.startFlow(request, getUnstakeLqtyFlowDefinition(request));
			}
			// startFlow resolves even when a step fails (the context records the
			// error on the flow rather than throwing), so only treat the form as
			// done when the flow actually succeeded — otherwise keep the amount
			// so the user can retry.
			if (txContext.isComplete) {
				amount = '';
				await governance.refresh(wallet.address as Address);
				refreshNonce += 1;
			}
		} catch (error) {
			console.error(`Failed to start ${mode} flow:`, error);
			buildError =
				error instanceof Error
					? `Could not prepare the transaction: ${error.message}`
					: 'Could not prepare the transaction. Check your connection and try again.';
		} finally {
			isSubmitting = false;
		}
	}
</script>

<form class="action-form" onsubmit={handleSubmit}>
	{#if buildError}
		<Alert variant="error" title="Transaction not started">{buildError}</Alert>
	{/if}

	<!-- Current Stats -->
	<div class="stats-row">
		<div class="stat">
			<span class="stat-label">Currently Staked</span>
			<TokenAmount value={stakedNumber} symbol="LQTY" />
		</div>
		<div class="stat">
			<span class="stat-label">Available Balance</span>
			<TokenAmount value={balanceNumber} symbol="LQTY" />
		</div>
	</div>

	<!-- Amount Input -->
	<AmountInput
		bind:value={amount}
		symbol="LQTY"
		label={isStake ? 'Amount to Stake' : 'Amount to Unstake'}
		{maxValue}
		placeholder="0.00"
	/>

	<!-- Preview -->
	<div class="preview">
		<h3 class="preview-title">After {isStake ? 'Staking' : 'Unstaking'}</h3>
		<div class="preview-grid">
			<div class="preview-item">
				<span class="preview-label">New Staked Balance</span>
				<span class="preview-value">
					<Amount value={newStakedNumber} decimals={2} suffix=" LQTY" />
				</span>
			</div>
		</div>
		<p class="preview-note">Voting power accrues over time in proportion to your stake.</p>
	</div>

	{#if !wallet.isConnected}
		<Button type="button" variant="primary" size="lg" onclick={() => wallet.connect()}>
			Connect Wallet
		</Button>
	{:else}
		<Button
			type="submit"
			variant={isStake ? 'primary' : 'secondary'}
			size="lg"
			disabled={!isValid || isSubmitting}
		>
			{isSubmitting ? 'Processing...' : isStake ? 'Stake LQTY' : 'Unstake LQTY'}
		</Button>
	{/if}
</form>

<style>
	.action-form {
		display: flex;
		flex-direction: column;
		gap: var(--space-24);
		max-width: 480px;
	}

	.stats-row {
		display: grid;
		grid-template-columns: 1fr 1fr;
		gap: var(--space-16);
	}

	.stat {
		display: flex;
		flex-direction: column;
		gap: var(--space-4);
		padding: var(--space-12);
		background-color: var(--color-surface);
		border-radius: var(--radius-md);
	}

	.stat-label {
		font-size: var(--text-sm);
		color: var(--color-content-alt);
	}

	.preview {
		display: flex;
		flex-direction: column;
		gap: var(--space-12);
		padding: var(--space-16);
		background-color: var(--color-surface);
		border: 1px solid var(--color-border);
		border-radius: var(--radius-lg);
	}

	.preview-title {
		font-size: var(--text-sm);
		font-weight: var(--weight-semibold);
		margin: 0;
		color: var(--color-content-alt);
	}

	.preview-grid {
		display: grid;
		grid-template-columns: 1fr 1fr;
		gap: var(--space-12);
	}

	.preview-item {
		display: flex;
		flex-direction: column;
		gap: var(--space-4);
	}

	.preview-label {
		font-size: var(--text-sm);
		color: var(--color-content-alt);
	}

	.preview-value {
		font-weight: var(--weight-semibold);
	}

	.preview-note {
		font-size: var(--text-sm);
		color: var(--color-content-alt);
		margin: 0;
	}
</style>

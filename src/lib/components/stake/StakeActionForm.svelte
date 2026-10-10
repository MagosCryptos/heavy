<script lang="ts">
	import { AmountInput } from '#lib/components/forms/index.js';
	import { Amount, TokenAmount } from '#lib/components/display/index.js';
	import { Button, Alert } from '#lib/components/ui/index.js';
	import { wallet, governance } from '#lib/stores/index.js';
	import {
		describeFlowStartError,
		txContext,
		getStakeLqtyFlowDefinition,
		getUnstakeLqtyFlowDefinition,
		type StakeLqtyRequest,
		type UnstakeLqtyRequest
	} from '#lib/transactions/index.js';
	import { readLqtyBalance } from '#lib/web3/index.js';
	import {
		exceedsBalance,
		insufficientBalanceMessage,
		exceedsPositionMessage
	} from '#lib/validation/balance.js';
	import { AsyncValue } from '#lib/utils/asyncValue.svelte.js';
	import type { Address } from '#lib/types/index.js';
	import { formatEther } from 'viem';
	import {
		parseDecimal,
		toFloat,
		isInvalidNumber,
		INVALID_NUMBER_MESSAGE
	} from '#lib/utils/decimal.js';

	let { mode }: { mode: 'stake' | 'unstake' } = $props();
	const isStake = $derived(mode === 'stake');

	let amount = $state('');
	let isSubmitting = $state(false);
	// Building a flow reads on-chain preconditions (allowances, whether the
	// staking proxy exists). Those reads can fail, and startFlow rejects before
	// the tx modal ever opens — so this is the only place that failure can be
	// shown at all.
	let buildError = $state<string | null>(null);

	$effect(() => {
		if (wallet.address) {
			governance.refresh(wallet.address as Address);
		}
	});

	// User's LQTY wallet balance feeds the stake max. Refreshed after a
	// stake/unstake: wallet.address is unchanged by a stake, so it can't trigger
	// the reload on its own and 'Available Balance' would stay pre-transaction.
	const lqtyBalance = new AsyncValue(
		() => {
			const account = wallet.address;
			return account ? () => readLqtyBalance(account) : null;
		},
		{ label: 'fetch LQTY balance' }
	);

	const stakedLqty = $derived(governance.userState?.stakedLQTY ?? 0n);
	const stakedNumber = $derived(Number(stakedLqty) / 1e18);
	const balanceNumber = $derived(
		lqtyBalance.current !== null ? Number(lqtyBalance.current) / 1e18 : 0
	);

	// What the user typed, parsed exactly; 0 when it isn't a number (the
	// field shows why, and isValid below refuses 0)
	const amountBn = $derived(parseDecimal(amount) ?? 0n);
	const amountNumber = $derived(toFloat(amountBn));

	const maxValue = $derived(
		isStake
			? lqtyBalance.current !== null
				? formatEther(lqtyBalance.current)
				: ''
			: stakedLqty > 0n
				? formatEther(stakedLqty)
				: ''
	);

	// Said in the field, rather than leaving the button disabled with no reason
	const amountError = $derived(
		isStake
			? exceedsBalance(amountBn, lqtyBalance.current)
				? insufficientBalanceMessage('LQTY')
				: ''
			: exceedsBalance(amountBn, stakedLqty)
				? exceedsPositionMessage('stake')
				: ''
	);

	const isValid = $derived(
		wallet.isConnected &&
			amountBn > 0n &&
			(isStake
				? lqtyBalance.current !== null && amountBn <= lqtyBalance.current
				: amountBn <= stakedLqty)
	);

	const newStakedNumber = $derived(
		isStake ? stakedNumber + amountNumber : Math.max(0, stakedNumber - amountNumber)
	);

	async function handleSubmit(e: Event) {
		e.preventDefault();
		if (!wallet.address || !isValid) return;

		const account = wallet.address;
		// Also after a completion through Retry; a failed flow keeps the
		// amount so the user can retry
		const onSuccess = () => {
			amount = '';
			governance.refresh(account);
			lqtyBalance.refresh();
		};

		isSubmitting = true;
		buildError = null;
		try {
			if (isStake) {
				const request: StakeLqtyRequest = {
					flowId: 'stakeLqty',
					account,
					amount: amountBn
				};
				await txContext.startFlow(request, getStakeLqtyFlowDefinition(request), { onSuccess });
			} else {
				const request: UnstakeLqtyRequest = {
					flowId: 'unstakeLqty',
					account,
					amount: amountBn
				};
				await txContext.startFlow(request, getUnstakeLqtyFlowDefinition(request), { onSuccess });
			}
		} catch (error) {
			console.error(`Failed to start ${mode} flow:`, error);
			buildError = describeFlowStartError(error);
		} finally {
			isSubmitting = false;
		}
	}
</script>

<form class="action-form" onsubmit={handleSubmit}>
	{#if governance.userStateError}
		<Alert variant="error" title="Stake unavailable">
			Couldn't load your staked LQTY. Refresh the page to try again.
		</Alert>
	{/if}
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
		error={isInvalidNumber(amount) ? INVALID_NUMBER_MESSAGE : amountError}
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

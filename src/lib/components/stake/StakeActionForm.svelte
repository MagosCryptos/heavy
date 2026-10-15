<script lang="ts">
	import { AmountInput } from '#lib/components/forms/index.js';
	import { Amount, UpdateBox, ValueUpdate } from '#lib/components/display/index.js';
	import { Button, Alert } from '#lib/components/ui/index.js';
	import StakeStateError from './StakeStateError.svelte';
	import { wallet, governance } from '#lib/stores/index.js';
	import {
		describeFlowStartError,
		txContext,
		getStakeLqtyFlowDefinition,
		getUnstakeLqtyFlowDefinition,
		unstakeVoteEffect,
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
	import type { Address, InitiativeStatus } from '#lib/types/index.js';
	import { formatEther } from 'viem';
	import {
		parseDecimal,
		toFloat,
		isInvalidNumber,
		INVALID_NUMBER_MESSAGE
	} from '#lib/utils/decimal.js';
	import { formatNumber } from '#lib/utils/format.js';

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

	// What the user typed, parsed exactly; 0 when it isn't a number (the
	// field shows why, and isValid below refuses 0)
	const amountBn = $derived(parseDecimal(amount) ?? 0n);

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

	// The stake and the wallet's LQTY before and after, exact; an unread
	// figure shows as "—" rather than 0
	const knownStake = $derived(governance.userState?.stakedLQTY ?? null);
	const newStake = $derived.by(() => {
		if (knownStake === null) return null;
		if (isStake) return knownStake + amountBn;
		return knownStake > amountBn ? knownStake - amountBn : 0n;
	});
	const newWalletBalance = $derived.by(() => {
		const balance = lqtyBalance.current;
		if (balance === null) return null;
		if (isStake) return balance > amountBn ? balance - amountBn : 0n;
		return balance + (knownStake !== null && amountBn > knownStake ? knownStake : amountBn);
	});

	// What unstaking this much does to the votes, from what the stores hold: the
	// flow decides again from the chain when it runs
	const voteEffect = $derived.by(() => {
		const state = governance.userState;
		if (isStake || !state || amountBn === 0n || amountBn > state.stakedLQTY) return 'none';
		const statuses = Object.fromEntries(
			Object.entries(governance.initiativeStates).map(([address, s]) => [address, s.status])
		) as Record<Address, InitiativeStatus>;
		return unstakeVoteEffect(state, statuses, amountBn);
	});
	const VOTES_NOTE = {
		none: '',
		reset: 'It also resets all your votes.',
		recast:
			'It also resets your votes and casts them again on the initiatives still open, scaled to the stake that remains.',
		unknown: 'If it takes more than your unallocated LQTY, it also resets your votes.'
	} as const;
	const VOTES_REVIEW = {
		none: null,
		reset: 'Reset',
		recast: 'Reset, then cast again on the initiatives still open',
		unknown: 'Reset if the amount is more than your unallocated LQTY'
	} as const;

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
				const votes = VOTES_REVIEW[voteEffect];
				await txContext.startFlow(request, getUnstakeLqtyFlowDefinition(request), {
					onSuccess,
					// What it does besides moving the LQTY
					review: [
						{ label: 'Unstake', value: `${formatNumber(toFloat(amountBn), 4)} LQTY` },
						...(newStake === null
							? []
							: [{ label: 'Staked after', value: `${formatNumber(toFloat(newStake), 4)} LQTY` }]),
						{ label: 'Rewards', value: 'Accrued LUSD and ETH are paid out to you' },
						...(votes === null ? [] : [{ label: 'Votes', value: votes }])
					]
				});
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
	<StakeStateError />
	{#if buildError}
		<Alert variant="error" title="Transaction not started">{buildError}</Alert>
	{/if}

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
	<UpdateBox title={isStake ? 'After Staking' : 'After Unstaking'}>
		<ValueUpdate label="Staked">
			{#snippet before()}
				<Amount value={knownStake} decimals={2} suffix=" LQTY" />
			{/snippet}
			{#snippet after()}
				<Amount value={newStake} decimals={2} suffix=" LQTY" />
			{/snippet}
		</ValueUpdate>
		<ValueUpdate label="In Wallet">
			{#snippet before()}
				<Amount value={lqtyBalance.current} decimals={2} suffix=" LQTY" />
			{/snippet}
			{#snippet after()}
				<Amount value={newWalletBalance} decimals={2} suffix=" LQTY" />
			{/snippet}
		</ValueUpdate>
		{#if isStake}
			<p class="preview-note">Voting power accrues over time in proportion to your stake.</p>
		{:else}
			<p class="preview-note">
				Unstaking pays out the LUSD and ETH rewards accrued to your stake. {VOTES_NOTE[voteEffect]}
			</p>
		{/if}
	</UpdateBox>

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

	.preview-note {
		font-size: var(--text-sm);
		color: var(--color-content-alt);
		margin: 0;
	}
</style>

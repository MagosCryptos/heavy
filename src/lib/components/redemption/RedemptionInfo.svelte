<script lang="ts">
	// Upstream's "Redemptions in a nutshell" (RedemptionInfo, content.tsx),
	// next to the interest rate on borrow and multiply: the rate decides how
	// soon a loan gets redeemed
	const titleId = $props.id();
</script>

<section class="redemption-info" aria-labelledby={titleId}>
	<header>
		<h3 id={titleId} class="title">Redemptions in a nutshell</h3>
		<p class="subtitle">
			Redemptions help keep BOLD at $1 without a central party. A redemption lowers a loan's
			collateral and debt by the same value, so its owner loses nothing on it.
		</p>
	</header>
	<ul class="items">
		<li>Redemptions happen when BOLD trades below $1.</li>
		<li>They reach the loans with the lowest interest rates first.</li>
		<li>A higher interest rate lowers your loan's redemption risk.</li>
	</ul>
	<a
		class="learn-more"
		href="https://docs.liquity.org/v2-faq/redemptions-and-delegation"
		target="_blank"
		rel="noopener noreferrer"
	>
		Learn more about redemptions ↗
	</a>
</section>

<style>
	.redemption-info {
		display: flex;
		flex-direction: column;
		gap: var(--space-12);
		padding: var(--space-16);
		background-color: var(--color-surface);
		border: 1px solid var(--color-border);
		border-radius: var(--radius-md);
	}

	header {
		display: flex;
		flex-direction: column;
		gap: var(--space-4);
	}

	.title {
		margin: 0;
		font-size: var(--text-base);
		font-weight: var(--weight-semibold);
	}

	.subtitle {
		margin: 0;
		font-size: var(--text-sm);
		color: var(--color-content-alt);
	}

	.items {
		display: flex;
		flex-direction: column;
		gap: var(--space-8);
		margin: 0;
		padding-left: var(--space-20);
		font-size: var(--text-sm);
	}

	.learn-more {
		align-self: flex-start;
		font-size: var(--text-sm);
		color: var(--color-primary);
	}
</style>

// Several transactions in a row, seen through as one piece of work. What a
// Web3Transaction is for one write this is for the writes one request takes
// (an approval, then the action): it builds its steps, waits where it has to
// (the account's transactions still to be mined, a summary to confirm), runs
// each step as a Web3Transaction, and stops when the wallet is no longer the
// account it was made for.
//
// It is one run: made for one request, and done with once it has succeeded or
// been stopped. Which one is on screen, what is shown around it (a summary,
// where its buttons lead) and what replaces what are whoever holds it's. What
// every flow of an app shares (who signs, on which chain, how a failure is
// said) the app tells the layer once: `configure({ flows })`.

import type { Config } from '@wagmi/core';
import type { Abi, Address, Hash } from 'viem';
import { everyBlock } from './blockClock.js';
import { chainMoved } from './calls.js';
import { flowSettings } from './config.js';
import { contain, worded } from './contain.js';
import { drop, type Tag } from './invalidation.js';
import type { Deferral, SentTransaction } from './mining.js';
import { noncesOf } from './nonces.js';
import { valueOfWaiting } from './waitingTransactions.js';
import { Web3FlowStep, type Web3FlowStepOptions } from './web3FlowStep.svelte.js';
import { Web3TermsMovedError } from './web3TermsMovedError.js';
import { Web3Transaction } from './web3Transaction.svelte.js';
import { isSimulationRevert } from './write.js';

/** What every flow of the app shares, told once (`configure({ flows })`) */
export interface Web3FlowSettings {
	/** The read config: receipts and the chain head are read through it */
	wagmi: Config;
	/** The wallet, as the app holds it */
	signer: {
		/**
		 * The config that holds the wallet's connection, which a call is signed
		 * through; `wagmi` where it is left out, or null (not loaded yet)
		 */
		wagmi?: () => Config | null;
		/**
		 * The account connected now, if one is. Tracked as a $derived is: the
		 * count of its waiting transactions (`waitingTransactions`) follows it
		 */
		account: () => Address | null | undefined;
		/** The chain the wallet is on, when that is known */
		chainId: () => number | undefined;
		/** Has `changed` called whenever either changes, until the stop it returns */
		onChange: (changed: () => void) => () => unknown;
	};
	/** The chain every step is sent on */
	chain: { id: number };
	/**
	 * The errors a call can revert with beside those its own ABI declares,
	 * since a revert bubbles up through a contract that declares none of it:
	 * a simulation is decoded with them
	 */
	errors?: Abi;
	/** A step's failure, as the user is told it */
	describe: (error: unknown) => string;
	/** A flow that could not be started, as the user is told it; `describe` when left out */
	describeStart?: (error: unknown) => string;
	/**
	 * What the user is told where the flow itself stops and no step failed:
	 * the layer holds no sentence of its own
	 */
	messages: {
		/** A step is refused: the wallet is on another chain than `chain` */
		wrongNetwork: string;
		/** A step is refused: no account is connected */
		disconnected: string;
		/** A step is refused: the wallet is another account than the flow was made for */
		accountChanged: string;
		/** The account or the chain changed while a step was in the wallet or being mined */
		signerChanged: string;
		/** The transactions the flow was held behind were mined: it is spent */
		waitingMined: string;
		/**
		 * A step the wallet gave no answer for is not asked for again: one of the
		 * account's transactions that the flow never saw sent has been mined
		 * since, which may be that step. The flow is spent
		 */
		minedSince: string;
		/** A step's terms no longer hold, so the flow is spent: `failure` is the step's, as `describe` said it */
		termsMoved: (failure: string) => string;
	};
	/**
	 * How `account` is followed when its wallet hands back a request in place
	 * of a hash (a multisig), or nothing for one that answers with the
	 * transaction. Read as a flow is built; a rejection fails the build
	 */
	deferralFor?: (account: Address) => Promise<Deferral | undefined>;
	/**
	 * The transaction of `hash` as the node it was sent through holds it (the
	 * wallet's own), handed to each step's `Web3Transaction` (`lookUpSent`)
	 */
	lookUpSent?: (hash: Hash) => Promise<SentTransaction | null | undefined>;
}

interface Web3FlowOptions {
	/** What it is called, for whoever shows it */
	label: string;
	/** The account it is made for: the signer every step is held to */
	account: Address;
	/** Builds its steps, from the chain as it is when the flow is built */
	steps: () => Promise<Web3FlowStepOptions[]>;
	/** The kinds of data it changes, read again as each of its steps is mined, unless the step names its own */
	invalidates: readonly Tag[];
	/** It waits for `confirm()` before step 1: whoever holds it shows a summary first */
	review?: boolean;
	/**
	 * Runs once, when the flow succeeds, also through `retry()`. Handed a
	 * promise that settles once the reads that followed have
	 */
	onSuccess?: (refreshed: Promise<void>) => unknown;
}

/**
 *     const flow = new Web3Flow({
 *       label: 'Deposit',
 *       account,
 *       steps: () => depositSteps(account, amount),
 *       invalidates: ['balances', 'earn']
 *     });
 *     await flow.build();          // rejects when its steps can't be built
 *     const done = await flow.run();
 *
 * `run()` resolves whether the flow succeeded in that run. A failed one does
 * not reject: `status` is 'error' and `error` says why, and `retry()` takes
 * it up from the step that failed, unless it is `spent`.
 */
export class Web3Flow {
	readonly label: string;
	readonly account: Address;

	/**
	 * 'building' until its steps are built, and while a retry counts the
	 * account's transactions before it asks the wallet again; then 'held' (the
	 * account has transactions waiting to be mined), 'review' (waiting for
	 * `confirm()`) or 'ready'; 'pending' while its steps run; 'stopped' once it
	 * is no longer followed and had not ended
	 */
	status = $state<
		'idle' | 'building' | 'held' | 'review' | 'ready' | 'pending' | 'success' | 'error' | 'stopped'
	>('idle');
	steps = $state.raw<Web3FlowStep[]>([]);
	currentStepIndex = $state(0);
	/** The account's wallet answers with a request, not a transaction's hash */
	deferred = $state(false);
	/** Why it failed, as the user is told it */
	error = $state<string>();
	/** It failed, and a retry would send what no longer holds: it has to be made again */
	spent = $state(false);

	readonly #options: Web3FlowOptions;

	// The account's transactions waiting to be mined: the count every other
	// `waitingTransactions` of the account's shows. Once a block, as the flow
	// counts them while it is held, so one just made to decide the hold is not
	// made again as the held flow comes to be shown
	readonly #waiting = valueOfWaiting(() => this.account);
	// Settles once those it may be held behind have landed, from the count
	// that decides the hold on (`#countBeforeHold`)
	#waitedLanded: Promise<void> | null = null;

	// How many of the account's transactions the flow knows sent: those the
	// counts had shown when it was last cleared to ask the wallet (as it was
	// built, or sent anyway from a hold), and its own that the wallet has
	// answered for since. The chain mining more than that has mined one the
	// flow never saw sent. Null while no count has shown the account's
	#knownSent: number | null = null;

	// Which run of the steps is the current one: an earlier one touches nothing more
	#runs = 0;

	// The transaction the current run is seeing through. Stopping it ends the
	// wait for a request to be carried out, which has no timeout of its own
	#running: Web3Transaction | null = null;

	// Settles a flow held or waiting on its review: true on confirm(), false
	// when it is stopped before that, or when the transactions it was held
	// behind land
	#resolveGate: ((confirmed: boolean) => void) | null = null;

	// Ends the watch of the signer
	#unfollow: (() => unknown) | null = null;

	constructor(options: Web3FlowOptions) {
		this.#options = options;
		this.label = options.label;
		this.account = options.account;
	}

	/** How many of the account's transactions it is held behind; undefined when it isn't held */
	get waiting(): number | undefined {
		return this.status === 'held' ? (this.#waiting.current ?? undefined) : undefined;
	}

	get currentStep(): Web3FlowStep | null {
		return this.steps[this.currentStepIndex] ?? null;
	}

	/**
	 * The current step is a request waiting to be carried out (a multisig's
	 * proposal waiting for its co-signers), which can take days. Whoever was
	 * handed the request keeps it
	 */
	get isQueued(): boolean {
		return this.status === 'pending' && !!this.currentStep?.requestId && !this.currentStep.hash;
	}

	/** The current step's transaction has been sent and is waiting to be mined */
	get isMining(): boolean {
		return this.status === 'pending' && !!this.currentStep?.hash;
	}

	/**
	 * The wallet has been asked, or what it sent isn't mined yet, a step whose
	 * receipt wait failed included: letting go of the flow now loses track of
	 * it. A queued request is kept by whoever was handed it
	 */
	get inFlight(): boolean {
		return (
			(this.status === 'pending' && !this.isQueued) ||
			(this.status === 'error' && this.currentStep?.unmined === true)
		);
	}

	/**
	 * Build its steps, and read what decides how it starts: how the account's
	 * wallet answers, and whether it has transactions waiting to be mined.
	 * Rejects with what building failed with (the flow is then spent).
	 */
	async build(): Promise<void> {
		const { wagmi, deferralFor, describe, describeStart, lookUpSent } = flowSettings();
		const { steps, invalidates, review } = this.#options;

		this.status = 'building';
		this.#follow();

		let built: [Web3FlowStepOptions[], Deferral | undefined, number];
		try {
			// What the steps are built from is read now, not answered by what a
			// page read earlier in the block
			chainMoved();
			built = await Promise.all([steps(), deferralFor?.(this.account), this.#countBeforeHold()]);
		} catch (e) {
			if (this.status === 'building') {
				this.status = 'error';
				this.spent = true;
				this.error = worded(describeStart ?? describe, e);
			}
			this.#stopFollowing();
			throw e;
		}
		// Stopped meanwhile: nothing of it is shown, and nothing will be sent
		if (this.status !== 'building') return;
		const [stepOptions, deferral, waiting] = built;

		// Each step is a transaction of its own, which reads again what it
		// changed once it is mined: what the flow names, unless the step says
		// otherwise
		this.steps = stepOptions.map(
			(options) =>
				new Web3FlowStep(
					options,
					new Web3Transaction({
						wagmi,
						send: async () => {
							// Nothing has been sent for this step yet, so this is the
							// last point at which refusing costs nothing
							this.#assertSigner();
							const answer = await options.send();
							if (this.#knownSent !== null) this.#knownSent++;
							return answer;
						},
						invalidates: options.invalidates ?? invalidates,
						deferral,
						lookUpSent
					})
				)
		);
		this.deferred = deferral !== undefined;
		this.#clear();
		this.status = waiting > 0 ? 'held' : review ? 'review' : 'ready';
	}

	// The flow may ask the wallet from here on, past every transaction of the
	// account's the counts have shown sent
	#clear() {
		this.#knownSent = noncesOf(this.account).shown?.sent ?? null;
	}

	/**
	 * See it through from where it stands: built if it is not, held until
	 * `confirm()` while the account has transactions waiting, on its review
	 * until `confirm()`, then each step in turn. Resolves whether it succeeded
	 * in this run.
	 */
	async run(): Promise<boolean> {
		if (this.status === 'idle') await this.build();

		if (this.status === 'held') {
			if (!(await this.#holdBehindWaiting()) || this.status !== 'held') return false;
			this.#clear();
			this.status = this.#options.review ? 'review' : 'ready';
		}

		if (this.status === 'review') {
			const confirmed = await new Promise<boolean>((settle) => (this.#resolveGate = settle));
			if (!confirmed || this.status !== 'review') return false;
			this.status = 'ready';
		}

		if (this.status !== 'ready') return false;
		return this.#runFrom(0);
	}

	/**
	 * Take a failed flow up from the step that failed. Steps that succeeded
	 * are not sent again, and one that failed while it was being mined is
	 * waited for, not sent twice. One whose prompt is still open waits for the
	 * wallet's answer. A step with neither is asked of the wallet again, which
	 * `#clearToAskAgain` decides. Nothing for a flow that is spent.
	 */
	async retry(): Promise<void> {
		if (this.status !== 'error' || this.spent) return;
		const step = this.currentStep;
		if (!step) return;

		this.error = undefined;
		step.error = undefined;
		this.#follow();
		const answered = step.hash !== undefined || step.requestId !== undefined;
		const asksAgain = !answered && !step.transaction.asking;
		if (asksAgain && !(await this.#clearToAskAgain())) return;
		await this.#runFrom(this.currentStepIndex);
	}

	/**
	 * Whether the wallet may be asked again for a step it gave no answer for.
	 * An ask whose answer was lost (the request expired on the page's side, the
	 * wallet's channel dropped) may have been sent all the same: asked again,
	 * both went through. So the account's transactions are counted first, and
	 * the wallet is asked again only when none of them waits and the chain has
	 * mined no more of them than the flow knew sent: those the counts had shown
	 * when it was cleared, and its own that the wallet answered for.
	 *
	 * - One the flow never saw sent has been mined: it may be this step, and
	 *   nothing says so. The flow is spent, to be made again from what the page
	 *   then shows.
	 * - Some wait: the flow is held behind them until `confirm()`, as a new one
	 *   is, and spent as they land.
	 *
	 * With the wallet on another account the step's own guard speaks, and
	 * nothing of the flow's account is counted. Where the count can't be made
	 * the last one decides, as when the flow is built.
	 */
	async #clearToAskAgain(): Promise<boolean> {
		if (flowSettings().signer.account()?.toLowerCase() !== this.account.toLowerCase()) return true;

		// Claim this run, as the loop it leads to does: a stop meanwhile ends it
		this.#stopRun();
		const run = this.#runs;
		this.status = 'building';
		const waiting = await this.#countBeforeHold();
		if (run !== this.#runs) return false;

		const shown = noncesOf(this.account).shown;
		if (shown && this.#knownSent !== null && shown.mined > this.#knownSent) {
			this.status = 'error';
			this.spent = true;
			this.error = flowSettings().messages.minedSince;
			this.#stopFollowing();
			return false;
		}
		if (waiting === 0) return true;

		this.status = 'held';
		if (!(await this.#holdBehindWaiting()) || this.status !== 'held') return false;
		this.#clear();
		return true;
	}

	/**
	 * Start the steps of a flow on its review, or send a held one anyway (on
	 * to its review, when it has one). Nothing for a flow that waits on
	 * neither: only those two leave something to settle
	 */
	confirm(): void {
		this.#settleGate(true);
	}

	/**
	 * Stop following it: no further step asks the wallet. A transaction
	 * already sent can't be recalled, and one that is mined later still has
	 * its reads follow. One that had ended (success, error) stays as it ended.
	 */
	stop(): void {
		this.#stopRun();
		this.#stopFollowing();
		if (this.status !== 'success' && this.status !== 'error') this.status = 'stopped';
	}

	/** Detach the running loop, if any, and stop following its transaction */
	#stopRun() {
		this.#runs++;
		this.#running?.stop();
		this.#running = null;
		this.#settleGate(false);
	}

	#settleGate(confirmed: boolean) {
		const settle = this.#resolveGate;
		this.#resolveGate = null;
		settle?.(confirmed);
	}

	/** Watch the signer for as long as the flow can still send */
	#follow() {
		this.#unfollow ??= flowSettings().signer.onChange(() => this.#onSignerChange());
	}

	#stopFollowing() {
		const unfollow = this.#unfollow;
		this.#unfollow = null;
		if (unfollow) contain('Failed to stop following the wallet:', unfollow);
	}

	/**
	 * The account's transactions waiting to be mined, counted now. Where they
	 * can't be, as many as the last count said, which is what every value of it
	 * still shows; 0 with none made, since the count is a warning, and one that
	 * fails (the value reports it, as any does) is none by itself.
	 */
	#countWaiting(): Promise<number> {
		return this.#waiting.freshValue().catch(() => this.#waiting.current ?? 0);
	}

	// The count that decides whether the flow is held. What lands from here on
	// ends that hold: while this count is made and the steps are built, too
	#countBeforeHold(): Promise<number> {
		this.#waitedLanded = noncesOf(this.account).landing();
		return this.#countWaiting();
	}

	/**
	 * Hold while transactions the account sent earlier wait to be mined.
	 * Resolves true on `confirm()`; false when the flow is stopped, or when
	 * they land: its steps were built from the state before them, so it ends
	 * there, spent.
	 */
	async #holdBehindWaiting(): Promise<boolean> {
		// Once a block: their landing can't show sooner. A count that fails
		// proves nothing either way: it holds until one lands
		const stopRecounting = everyBlock(() => void this.#countWaiting());
		// Whichever count sees them land, this flow's or another's
		void this.#waitedLanded?.then(() => this.#endHold());
		try {
			return await new Promise<boolean>((settle) => (this.#resolveGate = settle));
		} finally {
			stopRecounting();
		}
	}

	// Those it is held behind have landed, and the count that saw it has had
	// everything read again
	#endHold() {
		// Settled before (sent anyway, stopped): the hold was over
		if (this.status !== 'held') return;
		this.status = 'error';
		this.spent = true;
		this.error = flowSettings().messages.waitingMined;
		this.#stopFollowing();
		this.#settleGate(false);
	}

	/**
	 * Run the steps in turn, from `startIndex`. The loop only ever touches the
	 * run it was started for: after every await it checks that no later run,
	 * and no stop, has taken its place.
	 */
	async #runFrom(startIndex: number): Promise<boolean> {
		const { onSuccess } = this.#options;

		// Claim this run: a loop already running is detached
		this.#stopRun();
		const run = this.#runs;

		this.status = 'pending';
		this.spent = false;

		// Each transaction has had its reads follow as it was mined, however
		// the run ends. The callback is handed those of the last one
		const succeeded = await this.#runSteps(run, startIndex);
		if (run !== this.#runs) return false;
		this.#stopFollowing();
		if (succeeded && onSuccess) {
			const refreshed = this.steps.at(-1)?.transaction.refreshed ?? Promise.resolve();
			// The transaction has landed: what is done after it can't fail the flow
			contain('Flow success callback failed:', () => onSuccess(refreshed));
		}
		return succeeded;
	}

	/** True when every step succeeded and the run is still the current one */
	async #runSteps(run: number, startIndex: number): Promise<boolean> {
		const { describe, messages } = flowSettings();
		const stale = () => run !== this.#runs;

		for (const [i, step] of this.steps.entries()) {
			if (i < startIndex) continue;
			if (stale()) return false;

			this.currentStepIndex = i;
			this.#running = step.transaction;

			try {
				// Stopped: this run was replaced or stopped at an await, and
				// must touch nothing more
				if ((await step.transaction.run()) === 'stopped') return false;
			} catch (e) {
				if (stale()) return false;

				// A refusal of its own the flow says as it was told to, a step's
				// failure as the app describes one
				let message = e instanceof SignerRefused ? e.message : worded(describe, e);

				// A step built from a quote reverting in its simulation means the
				// terms no longer hold. Sending the same ones again would revert
				// the same way, so the flow is spent
				const spent =
					e instanceof Web3TermsMovedError || (step.drops.length > 0 && isSimulationRevert(e));
				if (spent) {
					message = worded((failure) => messages.termsMoved(failure), message);
					// Whoever holds those terms would hand them over again: drop
					// them, and take fresh ones while the failure shows
					if (step.drops.length > 0) drop(step.drops);
				}

				step.error = { name: e instanceof Error ? e.name : 'Error', message };
				this.status = 'error';
				this.error = message;
				this.spent = spent;
				return false;
			}
		}

		if (stale()) return false;
		this.status = 'success';
		return true;
	}

	/**
	 * Refuse to send unless the wallet is still the account the flow was made
	 * for, on the chain the app is on: to fail with an explanation before the
	 * wallet ever prompts.
	 */
	#assertSigner() {
		const { signer, chain, messages } = flowSettings();
		const chainId = signer.chainId();
		if (chainId !== undefined && chainId !== chain.id)
			throw new SignerRefused(messages.wrongNetwork);

		const connected = signer.account()?.toLowerCase();
		if (!connected) throw new SignerRefused(messages.disconnected);
		if (connected !== this.account.toLowerCase()) throw new SignerRefused(messages.accountChanged);
	}

	/**
	 * The signer or the network changed under the flow. The step guard already
	 * refuses to send, but that only speaks at the next step: this says why at
	 * once.
	 */
	#onSignerChange() {
		// Nothing has been sent, and the steps being built, the summary, or the
		// transactions the flow is held behind, are the account before's
		if (
			this.status === 'building' ||
			this.status === 'held' ||
			this.status === 'review' ||
			this.status === 'ready'
		) {
			this.stop();
			return;
		}
		if (this.status !== 'pending') return;

		this.#stopFollowing();

		const message = flowSettings().messages.signerChanged;
		// The step's transaction has failed with the reason, which ends the loop
		// that runs it: its pending await can't turn this failure into a
		// success. One sent and not mined yet may still be waiting (`unmined`)
		const step = this.currentStep;
		if (step) {
			step.transaction.stop(new Error(message));
			step.error = { name: 'ContextChanged', message };
		}
		this.status = 'error';
		this.error = message;
	}
}

/** A step the flow refused to send: its message is one the layer was told (`messages`) */
class SignerRefused extends Error {}

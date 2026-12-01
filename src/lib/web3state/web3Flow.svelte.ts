// Several transactions in a row, seen through as one piece of work: the flow
// on screen. What a Web3Transaction is for one write this is for the writes a
// request takes (an approval, then the action): it builds their steps, holds
// the flow a modal shows, gates it (a summary to confirm, the account's
// transactions still waiting to be mined), runs each step as a
// Web3Transaction, and stops when the wallet is no longer the signer the
// flow was built for.
//
// It knows nothing of the app. What a flow is (its steps, its wording, where
// its buttons lead) is the definition it is started with; who signs, on which
// chain, how an account that answers with a request is followed, and how a
// failure is said are passed in once, as the app makes its one instance.

import type { Config } from '@wagmi/core';
import type { Address, Hash } from 'viem';
import { everyBlock } from './blockClock.js';
import { chainMoved } from './calls.js';
import { drop, invalidate, type Register, type Tag } from './invalidation.js';
import type { Deferral } from './mining.js';
import { Web3Transaction } from './web3Transaction.svelte.js';

/**
 * Where a flow's buttons lead, in the app's own shape: it declares `link` on
 * `Register` (as it does its tags), so a link to a route the app doesn't have
 * fails its type check. Any path and label until it has.
 */
export type FlowLink = Register extends { link: infer Named }
	? Named
	: { path: string; label: string };

/** One line of the summary a flow shows before step 1 */
export interface FlowReviewItem {
	label: string;
	value: string;
}

/** A step as a flow's definition builds it */
export interface FlowStepDefinition {
	id: string;
	label: string;
	/** Asks the wallet and returns what it hands back; it sends and does not wait */
	execute: () => Promise<Hash>;
	/**
	 * The step sends terms fixed when the flow was built (a minimum out, a
	 * flash-loan size). Once its simulation reverts, sending the same terms
	 * again can't succeed, so the flow must be started again
	 */
	quoteBound?: boolean;
	/** The kinds of data this step changes, where that is not what its flow names */
	invalidates?: readonly Tag[];
}

/** What a flow is, for one kind of request */
export interface FlowDefinition<Request> {
	title: string | ((request: Request) => string);
	getSteps: (request: Request) => Promise<FlowStepDefinition[]>;
	getSuccessMessage: (request: Request) => string;
	getBackLink?: (request: Request) => FlowLink;
	getSuccessLink?: (request: Request) => FlowLink;
	/** The kinds of data the flow changes, read again as each of its steps is mined */
	invalidates?: readonly Tag[];
}

/** What a modal shows of a step, read from its transaction */
export interface FlowStepState {
	id: string;
	label: string;
	// 'pending' while the wallet is asked, 'confirming' until the transaction is mined
	status: 'idle' | 'pending' | 'confirming' | 'success' | 'error';
	txHash?: Hash;
	/** The request the wallet handed back in place of a hash, until it is carried out */
	safeTxHash?: Hash;
	error?: { name: string; message: string };
	/** Failed while waiting for its receipt: the transaction may still be waiting to be mined */
	unmined?: boolean;
}

/** The flow on screen */
export interface FlowState {
	title: string;
	steps: FlowStepState[];
	currentStepIndex: number;
	// 'held': the account has transactions waiting to be mined
	// 'review': showing its summary, waiting for the user to confirm step 1
	status: 'idle' | 'held' | 'review' | 'pending' | 'success' | 'error';
	/** How many of the account's transactions were waiting to be mined, while held */
	waiting?: number;
	/** The account's wallet answers with a request, not a transaction's hash */
	viaSafe: boolean;
	/** That account, when it does */
	safe?: Address;
	review?: FlowReviewItem[];
	/** Retry would send steps built from what no longer holds */
	needsRestart?: boolean;
	error?: string;
	successMessage?: string;
	backLink?: FlowLink;
	successLink?: FlowLink;
}

/** What a flow can be started with */
export interface FlowStartOptions {
	/** Runs once the flow is confirmed, also through a retry; handed the promise of the reads that follow */
	onSuccess?: (refreshed: Promise<void>) => unknown;
	/** A summary to confirm before step 1 */
	review?: FlowReviewItem[];
}

/** What the app tells its one runner of flows */
export interface Web3FlowOptions {
	/** The read config: receipts and the chain head are read through it */
	wagmi: Config;
	/** The wallet, as the app holds it */
	signer: {
		/** The account connected now, if one is */
		account: () => Address | null | undefined;
		/** The chain the wallet is on, when that is known */
		chainId: () => number | undefined;
		/** Has `changed` called whenever either changes, for the app's lifetime */
		onChange: (changed: () => void) => unknown;
	};
	/** The chain every step is sent on */
	chain: { id: number; name: string };
	/** A failure, as the user is told it */
	describe: (error: unknown) => string;
	/**
	 * How `account` is followed when its wallet hands back a request in place
	 * of a hash (a multisig), or nothing for one that answers with the
	 * transaction. Read as a flow starts; a rejection fails the start
	 */
	deferralFor?: (account: Address) => Promise<Deferral | undefined>;
	/**
	 * The account's transactions still waiting to be mined, which a new one
	 * would queue behind: with some, a flow is held before step 1. Left out,
	 * no flow is held
	 */
	waiting?: {
		count: (account: Address) => Promise<number>;
		/** Told of each transaction of a flow's that was mined */
		mined?: (account: Address, hash: Hash) => void;
		/** Told that a flow was held */
		held?: () => void;
	};
	/** Whether `error` is a step's simulation reverting, so before the wallet was asked */
	simulationReverted?: (error: unknown) => boolean;
	/** The tags of the terms a quote-bound step is built from, dropped when it reverts in its simulation */
	quoteTags?: readonly Tag[];
}

/**
 * What a step throws, before it asks the wallet, when the terms it was built
 * from no longer hold. Retrying sends the same terms again, so the flow must
 * be started again.
 */
export class TermsMovedError extends Error {
	constructor(message: string) {
		super(message);
		this.name = 'TermsMovedError';
	}
}

/**
 * A step of a flow: its transaction, which holds where it stands
 * (`Web3Transaction`), and what the modal shows of it. The failure shown is
 * the app's wording of what the transaction failed with.
 */
class FlowStep implements FlowStepState {
	readonly id: string;
	readonly label: string;
	readonly quoteBound: boolean;
	readonly transaction: Web3Transaction;
	error = $state<FlowStepState['error']>();

	constructor(def: FlowStepDefinition, transaction: Web3Transaction) {
		this.id = def.id;
		this.label = def.label;
		this.quoteBound = def.quoteBound === true;
		this.transaction = transaction;
	}

	get status() {
		return this.transaction.status;
	}

	get txHash() {
		return this.transaction.hash ?? undefined;
	}

	get safeTxHash() {
		return this.transaction.id ?? undefined;
	}

	get unmined() {
		return this.transaction.unmined;
	}
}

/**
 *     export const flows = new Web3Flow<AppRequest>({
 *       wagmi: readConfig,
 *       signer: { account: () => wallet.address, chainId: () => wallet.chainId, onChange: wallet.onChange },
 *       chain: { id: 1, name: 'Ethereum' },
 *       describe: describeError
 *     });
 *     await flows.startFlow(request, depositFlow, { onSuccess: clearForm });
 *
 * One instance for the app: it holds the one flow on screen. A request names
 * the account it was prepared for (`account`), which is the signer every step
 * of its flow is held to.
 */
export class Web3Flow<Request extends { account: Address } = { account: Address }> {
	readonly #options: Web3FlowOptions;

	// Current flow state
	#flow = $state<FlowState | null>(null);

	// The steps of the active flow, kept so a failed step can be retried
	#steps: FlowStep[] = [];

	// The active flow's success callback, kept for the same reason
	#onSuccess: FlowStartOptions['onSuccess'];

	// The signer the active flow was built for. Every request names the account
	// its arguments were prepared for, but a write that omits `account` is
	// signed by whatever wallet is connected when it runs. Pinning it here lets
	// a step refuse to execute under a different signer instead of mixing one
	// account's funds with another's parameters.
	#signer: Address | null = null;

	// Identifies the current run of the steps. Flow-object identity alone can't
	// express "this flow is still on screen but its loop must stop", which is
	// exactly what a mid-flight wallet change needs.
	#runEpoch = 0;

	// Identifies the current startFlow preparation. Building steps is async
	// (allowance reads, quotes) and there is no flow object to key off yet, so
	// #runEpoch can't cover it. Without this, a slow preparation installs its
	// flow over whatever started in the meantime.
	#prepEpoch = 0;

	// The transaction the current run is seeing through. Stopping it ends the
	// wait for a request to be carried out, which has no timeout of its own.
	#running: Web3Transaction | null = null;

	// Settles a flow held or waiting on its review: true on Confirm (or Send
	// anyway), false when it is dismissed or replaced before that, or when the
	// transactions it was held behind land
	#resolveGate: ((confirmed: boolean) => void) | null = null;

	// Modal visibility
	isOpen = $state(false);

	constructor(options: Web3FlowOptions) {
		this.#options = options;
		// Abandon an in-flight flow the moment the signer or network changes,
		// for the app's lifetime (there is one instance)
		options.signer.onChange(() => this.#onSignerChange());
	}

	/**
	 * True once this run has been superseded: the flow was dismissed or
	 * replaced, or a newer run (retry, or a cancellation) claimed the epoch.
	 */
	#isStale(flow: FlowState, epoch: number): boolean {
		return this.#flow !== flow || this.#runEpoch !== epoch;
	}

	/** Detach the running loop, if any, and stop following its transaction */
	#stopRun() {
		this.#runEpoch++;
		this.#running?.stop();
		this.#running = null;
		this.#settleGate(false);
	}

	#settleGate(confirmed: boolean) {
		const settle = this.#resolveGate;
		this.#resolveGate = null;
		settle?.(confirmed);
	}

	flow = $derived(this.#flow);
	currentStep = $derived(
		this.#flow && this.#flow.currentStepIndex >= 0
			? this.#flow.steps[this.#flow.currentStepIndex]
			: null
	);
	isComplete = $derived(this.#flow?.status === 'success');
	hasError = $derived(this.#flow?.status === 'error');

	/**
	 * The current step is a request waiting to be carried out (a multisig's
	 * proposal waiting for its co-signers), which can take days. The modal can
	 * be closed then: whoever was handed the request keeps it.
	 */
	isSafeQueued = $derived(
		this.#flow?.status === 'pending' && !!this.currentStep?.safeTxHash && !this.currentStep.txHash
	);

	/** Showing the flow's summary, waiting for Confirm before step 1 */
	isReview = $derived(this.#flow?.status === 'review');

	/**
	 * Held before step 1: the account has transactions waiting to be mined,
	 * and a new one would queue behind them
	 */
	isHeld = $derived(this.#flow?.status === 'held');

	/**
	 * The wallet has been asked, or what it sent isn't mined yet, a step whose
	 * receipt wait failed included. Leaving the page now loses track of it. A
	 * request waiting to be carried out is kept by whoever was handed it.
	 */
	inFlight = $derived(
		(this.#flow?.status === 'pending' && !this.isSafeQueued) ||
			(this.#flow?.status === 'error' && this.currentStep?.unmined === true)
	);

	/**
	 * The current step's transaction has been sent and is waiting to be mined.
	 * Until then a running flow is waiting on the wallet.
	 */
	isMining = $derived(this.#flow?.status === 'pending' && !!this.currentStep?.txHash);

	/**
	 * Start a new flow. Resolves whether this flow completed in its first run
	 * (its own, not whichever one is on screen by then); a failed one does not
	 * throw, and can still complete through `retry()`, so what must happen on
	 * success is `onSuccess`. Rejects when the steps can't be built, with no
	 * flow on screen.
	 */
	async startFlow<T extends Request>(
		request: T,
		definition: FlowDefinition<T>,
		options: FlowStartOptions = {}
	): Promise<boolean> {
		const { wagmi, deferralFor, waiting: waitingReads } = this.#options;

		// Claim this preparation. Anything that started building before now is
		// superseded and must not install its flow: the modal is not open yet,
		// so nothing stops the user from submitting another form while the
		// first build is still reading the chain.
		const prepEpoch = ++this.#prepEpoch;

		// Pin the signer these steps are being built for
		this.#signer = request.account;

		// What the steps are built from is read now, not answered by what a
		// page read earlier in the block
		chainMoved();
		const [stepDefs, deferral, waiting] = await Promise.all([
			definition.getSteps(request),
			deferralFor?.(request.account),
			this.#countWaiting(request.account)
		]);
		if (this.#prepEpoch !== prepEpoch) return false;

		// Each step is a transaction of its own, which reads again what it
		// changed once it is mined: what the flow names, unless the step says
		// otherwise
		const steps = stepDefs.map(
			(def) =>
				new FlowStep(
					def,
					new Web3Transaction({
						wagmi,
						send: async () => {
							// Nothing has been sent for this step yet, so this is the
							// last point at which refusing costs nothing
							this.#assertSigner();
							return def.execute();
						},
						invalidates: def.invalidates ?? definition.invalidates ?? [],
						deferral,
						// Its nonce is spent, reverted, replaced or not. A request's
						// is whoever carries it out's
						onMined: (receipt) => {
							if (!deferral) waitingReads?.mined?.(receipt.from, receipt.transactionHash);
						}
					})
				)
		);

		// A newer preparation may have run between the last await and here, and
		// it pinned its own signer. Re-pin ours now that this one has won.
		this.#signer = request.account;

		// A flow held or still waiting on its review is replaced, not confirmed,
		// and one still running is no longer followed
		this.#stopRun();

		const firstStatus = options.review ? 'review' : 'idle';
		this.#flow = {
			title: typeof definition.title === 'function' ? definition.title(request) : definition.title,
			steps,
			currentStepIndex: 0,
			status: waiting > 0 ? 'held' : firstStatus,
			waiting: waiting > 0 ? waiting : undefined,
			viaSafe: deferral !== undefined,
			safe: deferral ? request.account : undefined,
			review: options.review,
			successMessage: definition.getSuccessMessage(request),
			backLink: definition.getBackLink?.(request),
			successLink: definition.getSuccessLink?.(request)
		};
		const flow = this.#flow;

		this.isOpen = true;
		this.#steps = steps;
		this.#onSuccess = options.onSuccess;

		if (flow.status === 'held') {
			waitingReads?.held?.();
			const sendAnyway = await this.#holdBehindWaiting(flow, request.account);
			if (!sendAnyway || this.#flow !== flow) return false;
			flow.status = firstStatus;
		}

		if (options.review) {
			const confirmed = await new Promise<boolean>((settle) => (this.#resolveGate = settle));
			if (!confirmed || this.#flow !== flow) return false;
		}

		await this.#executeSteps(steps, 0);

		// Read off this run's own flow: the runner may hold a newer one by now
		return flow.status === 'success';
	}

	/**
	 * The account's transactions waiting to be mined. 0 when they can't be
	 * counted: the count is a warning, and a failed one holds nothing back.
	 */
	async #countWaiting(account: Address): Promise<number> {
		const reads = this.#options.waiting;
		if (!reads) return 0;
		try {
			return await reads.count(account);
		} catch (e) {
			console.warn('Could not check for transactions waiting to be mined:', e);
			return 0;
		}
	}

	/**
	 * Hold a flow while transactions the account sent earlier wait to be mined.
	 * Resolves true when the user sends anyway; false when the flow is
	 * dismissed or replaced, or when they land: its steps were built from the
	 * state before them, so it ends there, to be started again.
	 */
	async #holdBehindWaiting(flow: FlowState, account: Address): Promise<boolean> {
		// Once a block: their landing can't show sooner
		const stopRechecking = everyBlock(() => void this.#recheckWaiting(flow, account));
		try {
			return await new Promise<boolean>((settle) => (this.#resolveGate = settle));
		} finally {
			stopRechecking();
		}
	}

	async #recheckWaiting(flow: FlowState, account: Address) {
		// A failed count proves nothing either way: keep holding until one lands
		let waiting: number | null = null;
		try {
			waiting = (await this.#options.waiting?.count(account)) ?? null;
		} catch {
			// Held still
		}
		// Settled meanwhile (sent anyway, dismissed): the hold is over
		if (this.#flow !== flow || flow.status !== 'held' || !this.#resolveGate) return;
		if (waiting === null) return;
		if (waiting > 0) {
			flow.waiting = waiting;
			return;
		}

		flow.status = 'error';
		flow.needsRestart = true;
		flow.error =
			'The transaction this one was waiting behind has been mined. Start again, so this one is built from what it changed.';
		// What they changed is out of date wherever it is shown, and nothing
		// says what that was: everything
		void invalidate();
		this.#settleGate(false);
	}

	/**
	 * Execute steps in sequence, starting from the given index. The loop only
	 * ever mutates the run it was started for: after every await it re-checks
	 * both that the flow is the same object and that its epoch is still
	 * current.
	 */
	async #executeSteps(steps: FlowStep[], startIndex: number) {
		const flow = this.#flow;
		if (!flow) return;
		const onSuccess = this.#onSuccess;

		// Claim this run. Bumping the epoch detaches any loop already running,
		// and lets a signer change stop this one without nulling #flow: the
		// flow object has to survive so the modal can show why it stopped.
		this.#stopRun();
		const epoch = this.#runEpoch;

		flow.status = 'pending';
		flow.needsRestart = false;

		// Each transaction has had its reads follow as it was mined, however
		// the run ends. The callback is handed those of the last one
		if (await this.#runSteps(flow, epoch, steps, startIndex)) {
			runSuccessCallback(onSuccess, steps.at(-1)?.transaction.refreshed ?? Promise.resolve());
		}
	}

	/** True when every step succeeded and the run is still current */
	async #runSteps(
		flow: FlowState,
		epoch: number,
		steps: FlowStep[],
		startIndex: number
	): Promise<boolean> {
		const { describe, simulationReverted, quoteTags } = this.#options;

		for (const [i, step] of steps.entries()) {
			if (i < startIndex) continue;
			if (this.#isStale(flow, epoch)) return false; // Cancelled, replaced, or wallet changed

			flow.currentStepIndex = i;
			this.#running = step.transaction;

			try {
				// Stopped: this run was replaced or stopped at an await, and
				// must touch nothing more
				if ((await step.transaction.run()) === 'stopped') return false;
			} catch (e) {
				if (this.#isStale(flow, epoch)) return false;

				let message = describe(e);

				// A step built from a quote reverting in its simulation means the
				// terms no longer hold. Sending the same ones again would revert
				// the same way, so say it must be started again.
				const needsRestart =
					e instanceof TermsMovedError || (step.quoteBound && simulationReverted?.(e) === true);
				if (needsRestart) {
					message +=
						' This step was built from a quote taken when you started. Start again for a fresh one.';
					// The form behind the modal still holds that quote, which would
					// be sent again: drop it, and take a fresh one while the error shows
					if (quoteTags) drop(quoteTags);
				}

				step.error = { name: e instanceof Error ? e.name : 'Error', message };

				flow.status = 'error';
				flow.error = message;
				flow.needsRestart = needsRestart;
				return false;
			}
		}

		if (this.#isStale(flow, epoch)) return false;
		flow.status = 'success';
		return true;
	}

	/**
	 * Refuse to submit unless the wallet is still the one the flow was built
	 * for, on the chain the app is configured for: to fail with an explanation
	 * before the wallet ever prompts.
	 */
	#assertSigner() {
		const { signer, chain } = this.#options;
		const chainId = signer.chainId();
		if (chainId !== undefined && chainId !== chain.id) {
			throw new Error(`Wrong network: switch the wallet to ${chain.name} to continue.`);
		}

		const connected = signer.account()?.toLowerCase();
		if (!connected) {
			throw new Error('Wallet disconnected — reconnect to continue.');
		}
		if (this.#signer && connected !== this.#signer.toLowerCase()) {
			throw new Error(
				'Account changed since this transaction was prepared. Dismiss and start again from the new account.'
			);
		}
	}

	/**
	 * Abandon an in-flight flow when the signer or network changes underneath
	 * it. The step guard already refuses to submit, but that only speaks at the
	 * next step boundary; this surfaces the reason immediately.
	 */
	#onSignerChange() {
		const flow = this.#flow;
		if (!flow || flow.status === 'success' || flow.status === 'error') return;

		// Nothing has been sent, and the summary, or the transactions the flow
		// is held behind, are the old account's
		if (flow.status === 'review' || flow.status === 'held') {
			this.dismiss();
			return;
		}

		// Detach the running loop first, so it cannot overwrite this error with
		// a success when its pending await settles.
		this.#stopRun();

		const message =
			'Account or network changed while this transaction was in progress. It was stopped — any transaction already submitted will still complete on-chain.';
		// A step sent and not mined yet may still be waiting (`unmined`)
		const step = this.#steps[flow.currentStepIndex];
		if (step) {
			step.transaction.stop(new Error(message));
			step.error = { name: 'ContextChanged', message };
		}
		flow.status = 'error';
		flow.error = message;
	}

	/**
	 * Retry the failed flow from its failed step. Steps that already
	 * succeeded are not re-executed; a step that failed while confirming
	 * re-waits for its already-submitted transaction.
	 */
	async retry() {
		if (!this.#flow || this.#flow.status !== 'error') return;
		// Its terms are spent: a retry would send them again
		if (this.#flow.needsRestart) return;

		const resumeIndex = this.#flow.currentStepIndex;
		const step = this.#steps[resumeIndex];
		if (!step) return;

		this.#flow.error = undefined;
		step.error = undefined;

		await this.#executeSteps(this.#steps, resumeIndex);
	}

	/**
	 * Start the steps of a flow waiting on its review, or send a held one
	 * anyway (on to its review, when it has one)
	 */
	confirm() {
		const status = this.#flow?.status;
		if (status === 'review' || status === 'held') this.#settleGate(true);
	}

	/**
	 * Close the modal. A flow that is still running is cancelled, not just
	 * hidden: no further step prompts the wallet. A finished flow, success or
	 * error, has no loop running, so this just hides it.
	 */
	close() {
		this.isOpen = false;
		if (this.#flow && this.#flow.status !== 'success' && this.#flow.status !== 'error') {
			this.#forget();
		}
	}

	/** Dismiss and reset the flow */
	dismiss() {
		this.isOpen = false;
		this.#forget();
	}

	/** Stop the run, and let go of the flow and what was kept for it */
	#forget() {
		this.#stopRun();
		this.#prepEpoch++;
		this.#flow = null;
		this.#steps = [];
		this.#onSuccess = undefined;
		this.#signer = null;
	}
}

/**
 * Run a flow's success callback without letting it affect the flow: the
 * transaction has landed, and a callback that throws must not turn that into
 * an error on screen.
 */
function runSuccessCallback(onSuccess: FlowStartOptions['onSuccess'], refreshed: Promise<void>) {
	if (!onSuccess) return;
	try {
		const result = onSuccess(refreshed);
		if (result instanceof Promise) {
			result.catch((e) => console.error('Flow success callback failed:', e));
		}
	} catch (e) {
		console.error('Flow success callback failed:', e);
	}
}

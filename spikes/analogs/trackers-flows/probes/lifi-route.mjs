// PROBE lifi-route: @lifi/sdk 4.13.0, executeRoute / resumeRoute driven with a fake provider.
// Real: core/execution.ts (executeRoute, resumeRoute), BaseStepExecutor.executeStep and its error handling,
// StatusManager, prepareRestart, hasOpenTransaction, assertNoOpenTransaction, TransactionError's `final`.
// Fake: the provider and its two tasks (sign, wait), which stand in for a wallet and a chain. The fake executor picks
// its first task with the exported hasOpenTransaction, as EthereumStepExecutor.createPipeline does
// (sdk-provider-ethereum 4.13.0, src/core/EthereumStepExecutor.ts:176-182); that selection is the fake's copy, not
// the Ethereum provider's own code.
import {
	assertNoOpenTransaction,
	BaseStepExecutionTask,
	BaseStepExecutor,
	CLEARED_TRANSACTION_FIELDS,
	executeRoute,
	hasOpenTransaction,
	LiFiErrorCode,
	resumeRoute,
	SDKError,
	TaskPipeline,
	TransactionError,
	UnknownError
} from '@lifi/sdk';

console.log('PROBE lifi-route');

/** What the fake wallet and chain do, set by each scenario. */
const world = { signatures: [], waits: [], onWait: async () => {}, signDelay: 0 };

class SignTask extends BaseStepExecutionTask {
	async run({ step, statusManager }) {
		const action = statusManager.initializeAction({
			step,
			type: 'SWAP',
			chainId: 1,
			status: 'STARTED'
		});
		assertNoOpenTransaction(action);
		if (world.signDelay) await new Promise((r) => setTimeout(r, world.signDelay));
		const txHash = `0x${step.id}-${world.signatures.length + 1}`;
		world.signatures.push(txHash);
		statusManager.updateAction(step, 'SWAP', 'PENDING', {
			...CLEARED_TRANSACTION_FIELDS,
			txHash,
			signedAt: Date.now()
		});
		return { status: 'COMPLETED' };
	}
}

class WaitTask extends BaseStepExecutionTask {
	async run({ step, statusManager }) {
		const action = statusManager.findAction(step, 'SWAP');
		world.waits.push(action.txHash);
		await world.onWait(step, action);
		statusManager.updateAction(step, 'SWAP', 'DONE');
		statusManager.updateExecution(step, { status: 'DONE' });
		return { status: 'COMPLETED' };
	}
}

class FakeExecutor extends BaseStepExecutor {
	createContext = async (base) => base;
	parseErrors = async (error, step, action) =>
		new SDKError(
			error instanceof TransactionError ? error : new UnknownError(error.message, error),
			step,
			action
		);
	createPipeline = ({ step }) => {
		const swap = this.statusManager.findAction(step, 'SWAP');
		return new TaskPipeline(
			hasOpenTransaction(swap) ? [new WaitTask()] : [new SignTask(), new WaitTask()]
		);
	};
}

const client = {
	providers: [
		{ isAddress: () => true, getStepExecutor: async (options) => new FakeExecutor(options) }
	],
	getChainById: async (id) => ({ id })
};

const makeRoute = (id) => ({
	id,
	steps: ['a', 'b'].map((s) => ({
		id: `${id}${s}`,
		type: 'lifi',
		action: {
			fromChainId: 1,
			toChainId: 1,
			fromAddress: '0x00000000000000000000000000000000000000aa'
		}
	}))
});
const reset = () =>
	Object.assign(world, { signatures: [], waits: [], onWait: async () => {}, signDelay: 0 });
const statuses = (route) =>
	route.steps
		.map(
			(s) =>
				`${s.id}:${s.execution?.status ?? '-'}[${(s.execution?.actions ?? []).map((a) => `${a.type} ${a.status}${a.txFinal ? ' txFinal' : ''} ${a.txHash ?? ''}`).join('; ')}]`
		)
		.join('  ');

// --- 1. Asked twice while it runs
{
	reset();
	world.signDelay = 20;
	const route = makeRoute('r1');
	const [first, second] = await Promise.all([
		executeRoute(client, route),
		executeRoute(client, route)
	]);
	console.log(
		`1. executeRoute twice for one route id while it runs: signatures=${world.signatures.length} (two steps), same result object=${first === second}`
	);
	console.log(`   ${statuses(first)}`);
	console.log(
		`   the route object passed in is untouched: ${route.steps[0].execution === undefined}`
	);
}

// --- 2. A step fails with the outcome of its transaction unknown (no `final`): resume waits, does not sign again
{
	reset();
	let saved;
	const hook = (route) => (saved = structuredClone(route));
	world.onWait = async (step) => {
		if (step.id === 'r2b') throw new Error('RPC is down: receipt not read');
	};
	const error = await executeRoute(client, makeRoute('r2'), { updateRouteHook: hook }).catch(
		(e) => e
	);
	console.log(`2. a wait that failed without a verdict: rejected with code ${error.code}`);
	console.log(`   route the hook last saw: ${statuses(saved)}`);
	const signedBefore = world.signatures.length;
	world.onWait = async () => {};
	const resumed = await resumeRoute(client, saved, { updateRouteHook: hook });
	console.log(
		`   resumeRoute: signatures before=${signedBefore} after=${world.signatures.length}; waited on ${world.waits.at(-1)}`
	);
	console.log(`   ${statuses(resumed)}`);
}

// --- 3. The same, with a verdict (`final: true`, as a revert or a cancellation is thrown): resume signs a new one
{
	reset();
	let saved;
	const hook = (route) => (saved = structuredClone(route));
	world.onWait = async (step) => {
		if (step.id === 'r3b') {
			throw new TransactionError(
				LiFiErrorCode.TransactionFailed,
				'Transaction was reverted.',
				undefined,
				{ final: true }
			);
		}
	};
	await executeRoute(client, makeRoute('r3'), { updateRouteHook: hook }).catch((e) => e);
	console.log(`3. a wait that failed with a verdict: ${statuses(saved)}`);
	const signedBefore = world.signatures.length;
	world.onWait = async () => {};
	const resumed = await resumeRoute(client, saved, { updateRouteHook: hook });
	console.log(
		`   resumeRoute: signatures before=${signedBefore} after=${world.signatures.length} (step a not signed again: ${world.signatures.filter((h) => h.startsWith('0xr3a')).length === 1})`
	);
	console.log(`   ${statuses(resumed)}`);
}

// --- 4. A sign task reached with a transaction still open is refused
{
	const open = { type: 'SWAP', status: 'FAILED', txHash: '0xabc' };
	const final = { type: 'SWAP', status: 'FAILED', txHash: '0xabc', txFinal: true };
	let refused;
	try {
		assertNoOpenTransaction(open);
	} catch (e) {
		refused = e;
	}
	console.log(
		`4. hasOpenTransaction: FAILED with a hash=${hasOpenTransaction(open)}, FAILED with txFinal=${hasOpenTransaction(final)}, no hash=${hasOpenTransaction({ type: 'SWAP', status: 'FAILED' })}`
	);
	console.log(
		`   assertNoOpenTransaction on the first: code ${refused?.code} (${Object.entries(LiFiErrorCode).find(([, v]) => v === refused?.code)?.[0]})`
	);
}

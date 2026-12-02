// PROBE replicache-cookie-and-rebase
// replicache@15.3.0 with the in-memory store and a scripted puller and pusher (no network).
// Shows: (1) mutate() resolves once the mutation is applied locally, and the mutation
// stays pending; (2) a pull whose lastMutationIDChanges does not reach the mutation
// replays it on top of the new server snapshot (rebase); (3) a pull whose
// lastMutationIDChanges reaches it drops it, and the server's value stands;
// (4) the pull request carries the cookie of the snapshot held; (5) a response whose
// cookie is older than the one held is refused; (6) "ClientStateNotFound" is how the
// client is told the server no longer knows it.
import { Replicache } from 'replicache';

const log = (...a) => console.log(...a);
log('PROBE replicache-cookie-and-rebase');

const logged = [];
const text = (a) =>
	a instanceof Error
		? `${a.message}${a.causedBy ? ` <- ${a.causedBy.message}` : ''}`
		: typeof a === 'string'
			? a
			: JSON.stringify(a);
const logSink = {
	log(_level, _context, ...args) {
		logged.push(args.map(text).join(' '));
	}
};
/** What was logged or thrown since the last call. */
let mark = 0;
const said = () => {
	const lines = logged.slice(mark);
	mark = logged.length;
	return JSON.stringify(lines);
};
const pull = () => rep.pull({ now: true }).catch((e) => logged.push(`pull() rejected: ${text(e)}`));

/** What the scripted server answers to the next pull. */
let nextPull = null;
const pullRequests = [];
const pushRequests = [];

const rep = new Replicache({
	name: `probe-${Date.now()}`,
	kvStore: 'mem',
	pullInterval: null,
	pushDelay: 1,
	logLevel: 'info',
	logSinks: [logSink],
	mutators: {
		async increment(tx, by) {
			const now = (await tx.get('count')) ?? 0;
			await tx.set('count', now + by);
		}
	},
	puller: async (request) => {
		pullRequests.push(request);
		return {
			response: nextPull(request),
			httpRequestInfo: { httpStatusCode: 200, errorMessage: '' }
		};
	},
	pusher: async (request) => {
		pushRequests.push(request);
		return { httpRequestInfo: { httpStatusCode: 200, errorMessage: '' } };
	}
});
let stateNotFound = 0;
rep.onClientStateNotFound = () => {
	stateNotFound++;
};

const clientID = rep.clientID;
const seen = [];
rep.subscribe(
	(tx) => tx.get('count'),
	(value) => seen.push(value)
);
const count = () => rep.query((tx) => tx.get('count'));
const pending = async () =>
	(await rep.experimentalPendingMutations()).map((m) => `${m.name}#${m.id}`);
const settle = () => new Promise((r) => setTimeout(r, 30));

// 1. first pull: the server's snapshot at cookie 1
nextPull = () => ({
	cookie: 1,
	lastMutationIDChanges: {},
	patch: [{ op: 'put', key: 'count', value: 0 }]
});
await pull();
await settle();
log(
	'1. first pull sent cookie =',
	JSON.stringify(pullRequests[0].cookie),
	'; after it count =',
	await count()
);
said();

// 2. a local mutation
await rep.mutate.increment(1);
log('2. mutate() resolved: count =', await count(), '; pending =', JSON.stringify(await pending()));
await settle();
log(
	'   pushed:',
	JSON.stringify(
		pushRequests.at(-1)?.mutations.map((m) => ({ id: m.id, name: m.name, args: m.args }))
	)
);

// 3. a pull that brings another client's change and does not cover the mutation
nextPull = () => ({
	cookie: 2,
	lastMutationIDChanges: {},
	patch: [{ op: 'put', key: 'count', value: 5 }]
});
await pull();
await settle();
log(
	'3. pull sent cookie =',
	JSON.stringify(pullRequests.at(-1).cookie),
	'; server says count = 5, lastMutationIDChanges = {}'
);
log(
	'   count =',
	await count(),
	'(the mutation replayed on the new snapshot); pending =',
	JSON.stringify(await pending())
);

// 4. a pull that covers the mutation: the server's result stands
nextPull = () => ({
	cookie: 3,
	lastMutationIDChanges: { [clientID]: 1 },
	patch: [{ op: 'put', key: 'count', value: 60 }]
});
await pull();
await settle();
log(
	'4. pull sent cookie =',
	JSON.stringify(pullRequests.at(-1).cookie),
	'; server says count = 60, lastMutationIDChanges = {me: 1}'
);
log('   count =', await count(), '; pending =', JSON.stringify(await pending()));

// 5. a response whose cookie is older than the one held
nextPull = () => ({
	cookie: 2,
	lastMutationIDChanges: {},
	patch: [{ op: 'put', key: 'count', value: 5 }]
});
said();
await pull();
await settle();
log('5. server answers with cookie 2 while the client holds 3: count =', await count());
log('   said:', said());

// 6. the same cookie with a patch: taken as nothing new
nextPull = () => ({
	cookie: 3,
	lastMutationIDChanges: {},
	patch: [{ op: 'put', key: 'count', value: 999 }]
});
await pull();
await settle();
log('6. server answers with the cookie held (3) and a patch: count =', await count());
log('   said:', said());

// 7. a lastMutationID that goes backwards
nextPull = () => ({ cookie: 4, lastMutationIDChanges: { [clientID]: 0 }, patch: [] });
await pull();
await settle();
log(
	'7. server answers cookie 4 and lastMutationIDChanges = {me: 0} while the client holds 1: count =',
	await count()
);
log('   said:', said());

// 8. the server no longer knows the client
nextPull = () => ({ error: 'ClientStateNotFound' });
await pull();
await settle();
log(
	'8. server answers {error: "ClientStateNotFound"}: onClientStateNotFound called',
	stateNotFound,
	'time(s)'
);
log('   said:', said());

log('subscription saw count =', JSON.stringify(seen));
await rep.close();
process.exit(0);

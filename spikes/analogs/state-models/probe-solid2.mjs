// PROBE solid2: async createMemo of solid-js 2.0.4 (client build), no network.
import {
	createRoot,
	createSignal,
	createMemo,
	createEffect,
	createDeferred,
	isPending,
	latest,
	refresh,
	affects,
	flush,
	NotReadyError
} from './node_modules/solid-js/dist/solid.js';

console.log('PROBE solid2');
const tick = () => new Promise((r) => setTimeout(r, 0));

function deferred() {
	let resolve, reject;
	const promise = new Promise((res, rej) => ((resolve = res), (reject = rej)));
	promise.catch(() => {});
	return { promise, resolve, reject };
}
function attempt(fn) {
	try {
		return JSON.stringify(fn());
	} catch (e) {
		return e instanceof NotReadyError ? 'THROWS NotReadyError' : `THROWS ${e?.message ?? e}`;
	}
}
function see(label, memo, id) {
	const parts = [
		`read()=${attempt(memo)}`,
		`isPending=${attempt(() => isPending(() => memo()))}`,
		`latest=${attempt(() => latest(() => memo()))}`
	];
	if (id) parts.push(`id()=${attempt(id)}`, `latest(id)=${attempt(() => latest(id))}`);
	console.log(`${label}: ${parts.join(' ')}`);
}

async function scenario(name, make) {
	console.log(`--- ${name}`);
	await createRoot(async (dispose) => {
		try {
			await make();
		} catch (e) {
			console.log(`scenario threw: ${e?.message ?? e}`);
		}
		dispose();
	});
}

await scenario('eager or lazy', async () => {
	let calls = 0;
	const f = () => (calls++, new Promise(() => {}));
	createMemo(() => f());
	flush();
	console.log('A. createMemo nobody reads: fetcher calls =', calls);
	const lazy = createMemo(() => f(), { lazy: true });
	flush();
	console.log('A2. createMemo {lazy:true} nobody reads: fetcher calls =', calls);
	attempt(lazy);
	console.log('A3. after one read of the lazy memo: fetcher calls =', calls);
	const a = createMemo(() => f());
	const b = createMemo(() => f());
	flush();
	console.log('A4. two more memos over the same fetcher: fetcher calls =', calls);
	(void a, b);
});

await scenario('watched by an effect', async () => {
	const [id, setId] = createSignal(1);
	const pending = [];
	const user = createMemo(() => {
		const k = id();
		if (k == null) return undefined;
		const d = deferred();
		pending.push({ k, d });
		return d.promise;
	});
	const log = [];
	createEffect(() => ({ v: user(), p: isPending(() => user()) }), {
		effect: (x) => void log.push(`effect saw value=${JSON.stringify(x.v)} isPending=${x.p}`),
		error: (e) => void log.push(`effect error ${e?.message ?? e}`)
	});
	const drain = (label) => {
		console.log(`${label} | ${log.length ? log.join(' ; ') : '(effect did not run)'}`);
		log.length = 0;
	};
	flush();
	see('B. first read running', user, id);
	drain('B.');
	pending.at(-1).d.resolve('one');
	await tick();
	see('C. value', user, id);
	drain('C.');
	refresh(user);
	flush();
	see('D. refresh(user), same input', user, id);
	drain('D.');
	console.log('D. fetcher calls =', pending.length);
	pending.at(-1).d.resolve('one-b');
	await tick();
	see('D2. refresh answered', user, id);
	drain('D2.');
	affects(user);
	refresh(user);
	flush();
	see('D3. affects(user); refresh(user)', user, id);
	drain('D3.');
	pending.at(-1).d.resolve('one-c');
	await tick();
	see('D4. declared reload answered', user, id);
	drain('D4.');
	setId(2);
	see('E0. setId(2) before flush', user, id);
	flush();
	see('E. setId(2) after flush', user, id);
	drain('E.');
	pending.at(-1).d.resolve('two');
	await tick();
	see('E2. read for 2 answered', user, id);
	drain('E2.');
	refresh(user);
	flush();
	pending.at(-1).d.reject(new Error('boom'));
	await tick();
	see('F. refresh failed (older value existed)', user, id);
	drain('F.');
	refresh(user);
	flush();
	see('G. retry running after the failure', user, id);
	drain('G.');
	pending.at(-1).d.resolve('two-b');
	await tick();
	see('G2. retry answered', user, id);
	drain('G2.');
	setId(3);
	flush();
	pending.at(-1).d.reject(new Error('boom3'));
	await tick();
	see('H. input changed to 3 and its read failed', user, id);
	drain('H.');
	setId(null);
	flush();
	await tick();
	see('I. input null (compute returns undefined)', user, id);
	drain('I.');
});

await scenario('first read fails', async () => {
	const pending = [];
	const user = createMemo(() => {
		const d = deferred();
		pending.push(d);
		return d.promise;
	});
	const log = [];
	createEffect(() => user(), {
		effect: (v) => void log.push(`effect saw ${JSON.stringify(v)}`),
		error: (e) => void log.push(`effect error ${e?.message ?? e}`)
	});
	flush();
	pending.at(-1).reject(new Error('first failed'));
	await tick();
	see('J. first read failed', user);
	console.log('J. |', log.join(' ; '));
	log.length = 0;
	refresh(user);
	flush();
	see('K. retry running, nothing to show', user);
	console.log('K. fetcher calls =', pending.length, '|', log.join(' ; '));
	pending.at(-1).resolve('ok');
	await tick();
	see('L. retry answered', user);
	console.log('L. |', log.join(' ; '));
});

await scenario('createDeferred and loadingValue', async () => {
	const [id, setId] = createSignal(1);
	const pending = [];
	const rows = createDeferred(() => {
		const k = id();
		const d = deferred();
		pending.push({ k, d });
		return d.promise;
	});
	createEffect(
		() => rows(),
		() => {}
	);
	const p2 = [];
	const withLoading = createMemo(
		() => {
			const d = deferred();
			p2.push(d);
			return d.promise;
		},
		{ loadingValue: 'placeholder' }
	);
	createEffect(
		() => withLoading(),
		() => {}
	);
	flush();
	see('M. createDeferred first read running', rows, id);
	see('O. loadingValue, first read running', withLoading);
	pending.at(-1).d.resolve('rows-1');
	await tick();
	setId(2);
	flush();
	see('N. createDeferred after setId(2)', rows, id);
	pending.at(-1).d.reject(new Error('rows boom'));
	await tick();
	see('N2. createDeferred refetch failed', rows, id);
});

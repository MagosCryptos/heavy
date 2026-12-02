// PROBE solid1: createResource of solid-js 1.9.20, client build, no network.
import { createRoot, createSignal, createResource } from './node_modules/solid-js-v1/dist/solid.js';

console.log('PROBE solid1');
const tick = () => new Promise((r) => setTimeout(r, 0));

function deferred() {
	let resolve, reject;
	const promise = new Promise((res, rej) => ((resolve = res), (reject = rej)));
	return { promise, resolve, reject };
}

function see(label, r) {
	let call, latest;
	try {
		call = JSON.stringify(r());
	} catch (e) {
		call = `THROWS ${e.message}`;
	}
	try {
		latest = JSON.stringify(r.latest);
	} catch (e) {
		latest = `THROWS ${e.message}`;
	}
	console.log(
		`${label}: state=${r.state} loading=${r.loading} error=${r.error?.message} call()=${call} latest=${latest}`
	);
}

await createRoot(async () => {
	const [src, setSrc] = createSignal(null);
	const pending = [];
	let calls = 0;
	const [r, { refetch, mutate }] = createResource(src, (k, info) => {
		calls++;
		const d = deferred();
		pending.push({ k, info, d });
		return d.promise;
	});
	console.log('A. source null, nobody reads: fetcher calls =', calls);
	see('A. source null', r);
	setSrc(1);
	console.log('B. source 1, nobody reads: fetcher calls =', calls);
	see('B. first read running (same tick)', r);
	pending.at(-1).d.resolve('one');
	await tick();
	see('C. value', r);
	refetch();
	see('D. refetch, same source', r);
	console.log('D. fetcher info.refetching =', pending.at(-1).info.refetching, 'calls =', calls);
	refetch();
	console.log('D2. second refetch in the same tick: calls =', calls);
	await tick();
	refetch();
	console.log('D3. refetch a tick later while one runs: calls =', calls);
	const older = pending.at(-2);
	const newer = pending.at(-1);
	older.d.resolve('older-answer');
	await tick();
	see('D4. the replaced read answered', r);
	newer.d.resolve('one-b');
	await tick();
	see('D5. the newest read answered', r);
	setSrc(2);
	see('E. source changed to 2 (same tick)', r);
	pending.at(-1).d.reject(new Error('boom'));
	await tick();
	see('F. the read for 2 failed', r);
	refetch();
	see('G. retry running after a failure with an older value', r);
	pending.at(-1).d.reject(new Error('boom2'));
	await tick();
	see('G2. retry failed', r);
	mutate('typed');
	see('G3. mutate while errored', r);
	setSrc(null);
	await tick();
	see('H. source back to null after error', r);
	setSrc(3);
	pending.at(-1).d.resolve('three');
	await tick();
	see('H2. value for 3', r);
	setSrc(null);
	see('H3. source null after a value', r);
	setSrc(4);
	see('H4. source 4 running', r);
	setSrc(null);
	see('H5. source null while 4 runs', r);
	pending.at(-1).d.resolve('four');
	await tick();
	see('H6. the read for 4 answered after source went null', r);
});

await createRoot(async () => {
	const pending = [];
	const [r, { refetch }] = createResource(() => {
		const d = deferred();
		pending.push(d);
		return d.promise;
	});
	see('I. no source, first read running', r);
	pending.at(-1).reject(new Error('first failed'));
	await tick();
	see('J. first read failed', r);
	refetch();
	see('K. retry running, nothing to show', r);
	pending.at(-1).resolve('ok');
	await tick();
	see('L. retry answered', r);
});

await createRoot(async (dispose) => {
	let calls = 0;
	const f = (k) => (calls++, new Promise(() => {}));
	createResource(() => 7, f);
	createResource(() => 7, f);
	console.log('M. two resources, same fetcher and source: fetcher calls =', calls);
	dispose();
});

import { createRequire } from 'node:module';
const require = createRequire(new URL('./package.json', import.meta.url));
const { createQuery, retry, cache, keepFresh } = require('@farfetched/core');
const { createStore, createEvent } = require('effector');

console.log(
	'PROBE farfetched (@farfetched/core ' +
		JSON.parse(
			require('node:fs').readFileSync(
				new URL('./node_modules/@farfetched/core/package.json', import.meta.url)
			)
		).version +
		')'
);
const tick = (ms = 0) => new Promise((r) => setTimeout(r, ms));
function make(extra = {}) {
	const calls = [];
	const q = createQuery({
		...extra,
		handler: (p) => new Promise((resolve, reject) => calls.push({ p, resolve, reject }))
	});
	return { q, calls };
}
const show = (label, q) =>
	console.log(
		label.padEnd(46),
		JSON.stringify({
			data: q.$data.getState(),
			error: q.$error.getState()?.message ?? q.$error.getState(),
			status: q.$status.getState(),
			pending: q.$pending.getState(),
			idle: q.$idle.getState(),
			failed: q.$failed.getState(),
			succeeded: q.$succeeded.getState(),
			finished: q.$finished.getState(),
			stale: q.$stale.getState(),
			enabled: q.$enabled.getState()
		})
	);

{
	const { q, calls } = make();
	show('A1 made, never started', q);
	q.start(1);
	await tick();
	show('A2 start(1), running', q);
	calls[0].resolve('one');
	await tick();
	show('A3 start(1) resolved', q);
	q.refresh(1);
	await tick();
	console.log('A4 refresh(1) while fresh: handler calls =', calls.length);
	q.start(1);
	await tick();
	show('A5 start(1) again, running', q);
	calls[1].resolve('one-b');
	await tick();
	q.start(2);
	await tick();
	show('A6 start(2), running (other params)', q);
	calls[2].resolve('two');
	await tick();
	show('A7 start(2) resolved', q);
	q.start(3);
	await tick();
	calls[3].reject(new Error('boom'));
	await tick();
	show('A8 start(3) rejected', q);
	const before = calls.length;
	q.refresh(3);
	await tick();
	console.log(
		'A9 refresh(3) after failure, same params: new handler calls =',
		calls.length - before
	);
	q.refresh(4);
	await tick();
	console.log(
		'A9b refresh(4) after failure, other params: new handler calls =',
		calls.length - before
	);
	show('A10 after failure, read running', q);
	calls.at(-1).resolve('four');
	await tick();
	show('A11 resolved', q);
	q.reset();
	await tick();
	show('A12 reset()', q);
}
{
	const { q, calls } = make();
	q.start(1);
	q.start(2);
	await tick();
	calls[1].resolve('second');
	await tick();
	calls[0].resolve('first');
	await tick();
	show('B1 race: start(1),start(2); 2 lands, then 1', q);
}
{
	const { q, calls } = make({ initialData: 'INIT' });
	show('C1 initialData, never started', q);
	q.start(1);
	await tick();
	calls[0].resolve('one');
	await tick();
	q.start(1);
	await tick();
	calls[1].reject(new Error('boom'));
	await tick();
	show('C2 value then failed refresh', q);
}
{
	const { q, calls } = make();
	retry(q, { times: 2, delay: 20 });
	q.start(1);
	await tick();
	calls[0].resolve('one');
	await tick();
	q.start(1);
	await tick();
	calls[1].reject(new Error('e1'));
	await tick();
	show('D1 retry op: 1st attempt failed, waiting', q);
	await tick(30);
	show('D2 retry op: retry 1 running', q);
	calls[2].reject(new Error('e2'));
	await tick(30);
	calls[3].reject(new Error('e3'));
	await tick(30);
	show('D3 retry op: all attempts failed (calls=' + calls.length + ')', q);
}
{
	const $on = createStore(false);
	const turnOn = createEvent();
	$on.on(turnOn, () => true);
	const { q, calls } = make({ enabled: $on });
	q.start(1);
	await tick();
	show('E1 enabled:false, start(1) (calls=' + calls.length + ')', q);
	q.refresh(1);
	await tick();
	console.log('E2 enabled:false, refresh(1): calls =', calls.length);
	turnOn();
	await tick();
	show('E3 enabled turned true (calls=' + calls.length + ')', q);
}
{
	const { q, calls } = make();
	cache(q);
	q.start(1);
	await tick();
	calls[0].resolve('one');
	await tick();
	q.start(2);
	await tick();
	calls[1].resolve('two');
	await tick();
	q.start(1);
	await tick();
	show('F1 cache(q): start(1) again, cached hit', q);
	calls[2].resolve('one-new');
	await tick();
	show('F2 cache(q): remote landed', q);
}
